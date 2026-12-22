"""The event stream over a real uvicorn server and a real socket (DR-0071): a stop while a browser is
connected, and a browser that does not read. ``httpx.ASGITransport`` cannot show either one, because it has no
connection for uvicorn to wait for and no socket buffer to fill."""

from __future__ import annotations

import asyncio
import json
import time
from contextlib import asynccontextmanager, suppress

import httpx
from cryptography.fernet import Fernet

from seedpod.app.config import AppConfig
from tests.fakes import FakeProvider


@asynccontextmanager
async def _serving(tmp_path, test_config_dir):
    """``(app, server, the task that serves, port, key)``."""
    from seedpod.__main__ import build_http_server, build_server

    config = AppConfig(
        database_url=f"sqlite:///{tmp_path}/stop.db", secret_key_dev=Fernet.generate_key().decode(),
        config_dir=test_config_dir, background_tasks=False, api_host="127.0.0.1", api_port=0,
    )
    app = build_server(config, providers={"fake": FakeProvider()})
    server = build_http_server(app)
    task = asyncio.ensure_future(server.serve())
    try:
        while not server.started:
            assert not task.done(), "the server did not start"
            await asyncio.sleep(0.01)
        _, key = await app.services.api_keys.create_api_key(username="watcher", permissions=["events:stream"])
        yield app, server, task, server.servers[0].sockets[0].getsockname()[1], key
    finally:
        server.should_exit = server.force_exit = True
        with suppress(asyncio.CancelledError):
            await asyncio.wait_for(task, timeout=15)


async def test_a_stop_tells_the_open_stream_and_does_not_wait_for_it(tmp_path, test_config_dir):
    async with _serving(tmp_path, test_config_dir) as (app, server, task, port, key), httpx.AsyncClient() as client:
        url = f"http://127.0.0.1:{port}/api/events/stream"
        async with client.stream("GET", url, params={"token": key}, timeout=10) as response:
            assert response.status_code == 200
            started = time.monotonic()
            server.should_exit = True  # what uvicorn's signal handler does
            lines = [line async for line in response.aiter_lines() if line.startswith("data: ")]
        await asyncio.wait_for(task, timeout=10)

    assert [json.loads(line[len("data: "):])["type"] for line in lines] == ["server_shutdown"]
    assert time.monotonic() - started < 8  # it was 30 s, uvicorn's limit


async def test_a_browser_that_does_not_read_loses_its_stream_not_its_events(tmp_path, test_config_dir):
    async with _serving(tmp_path, test_config_dir) as (app, _server, _task, port, key):
        reader, writer = await asyncio.open_connection("127.0.0.1", port, limit=1024)
        writer.write(f"GET /api/events/stream?token={key} HTTP/1.1\r\nHost: test\r\n\r\n".encode())
        await writer.drain()
        while not app.hub.subscriber_count():
            await asyncio.sleep(0.01)

        sent = 0
        while app.hub.subscriber_count() and sent < 1000:  # fills the socket's buffers, then the queue
            app.hub.broadcast("workflow_progress", {"seq": sent, "message": "x" * 50_000})
            sent += 1
            await asyncio.sleep(0.001)
        assert app.hub.subscriber_count() == 0, "events were dropped, and the stream went on"

        received = b""
        async with asyncio.timeout(20):
            while chunk := await reader.read(1 << 20):
                received += chunk
                if received.endswith(b"0\r\n\r\n"):  # the end of a chunked answer
                    break
        writer.close()
        frames = [json.loads(line[len(b"data: "):]) for line in received.splitlines() if line.startswith(b"data: ")]
        seqs = [frame["data"]["seq"] for frame in frames]
        assert seqs == list(range(len(seqs)))  # no gap before the end
        assert 100 <= len(seqs) < sent
