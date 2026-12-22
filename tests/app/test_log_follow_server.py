"""Followed logs on a real uvicorn server (DR-0074), with the real transport and a ``kubectl`` that is a
script: the child must be gone when the reader goes, when its key stops working and when the server stops."""

from __future__ import annotations

import asyncio
import json
import os
import sys
import time
from contextlib import asynccontextmanager, suppress

import httpx
import pytest
from cryptography.fernet import Fernet

from seedpod.app.config import AppConfig
from seedpod.providers.contract import LOG_FOLLOW_STARTED, Progress
from tests.api.test_clusters import _birth_cluster, _promote_to_active, _set_kubeconfig
from tests.fakes import FakeProvider

_KUBECTL = """#!{python}
import os, sys, time
if sys.argv[1] == "version" or "--tail=0" in sys.argv:
    sys.exit(0)
with open({pids!r}, "a") as out:
    out.write(f"{{os.getpid()}}\\n")
pod = sys.argv[2]
if pod == "long-tail":
    for n in range(1000):
        print("2026-12-22T09:00:00Z " + str(n) + " " + "x" * 1900, flush=True)
    time.sleep(300)
n = 0
print("2026-12-22T09:00:00Z first", flush=True)
while pod != "quiet":
    n += 1
    print("2026-12-22T09:00:00Z " + str(n) + " " + "x" * 2000, flush=True)
    if pod == "slow-writer":
        time.sleep(0.02)
time.sleep(300)
"""


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


async def _until(true, seconds: float = 5) -> None:
    async with asyncio.timeout(seconds):
        while not true():
            await asyncio.sleep(0.01)


@pytest.fixture
def pids(tmp_path, monkeypatch):
    """Puts the script on PATH. Returns a function: the pids of the followers it has started."""
    log = tmp_path / "pids"
    script = tmp_path / "bin" / "kubectl"
    script.parent.mkdir()
    script.write_text(_KUBECTL.format(python=sys.executable, pids=str(log)))
    script.chmod(0o755)
    monkeypatch.setenv("PATH", f"{script.parent}{os.pathsep}{os.environ['PATH']}")
    return lambda: [int(line) for line in log.read_text().split()] if log.exists() else []


@asynccontextmanager
async def _serving(tmp_path, test_config_dir):
    from seedpod.__main__ import build_http_server, build_server

    config = AppConfig(
        database_url=f"sqlite:///{tmp_path}/follow.db", secret_key_dev=Fernet.generate_key().decode(),
        config_dir=test_config_dir, background_tasks=False, api_host="127.0.0.1", api_port=0,
    )
    app = build_server(config, providers={"fake": FakeProvider()})
    app.log_follows.check_seconds = 0.1
    server = build_http_server(app)
    task = asyncio.ensure_future(server.serve())
    try:
        while not server.started:
            assert not task.done(), "the server did not start"
            await asyncio.sleep(0.01)
        await _birth_cluster(app, "c1", slug="c1")
        await _promote_to_active(app, "c1")
        await _set_kubeconfig(app, "c1")
        row, key = await app.services.api_keys.create_api_key(username="reader", permissions=["clusters:read"])
        yield app, server, task, server.servers[0].sockets[0].getsockname()[1], row, {"Authorization": f"Bearer {key}"}
    finally:
        server.should_exit = server.force_exit = True
        with suppress(asyncio.CancelledError):
            await asyncio.wait_for(task, timeout=15)


def _url(port: int, pod: str) -> str:
    return f"http://127.0.0.1:{port}/api/clusters/c1/pods/default/{pod}/logs/follow"


async def _first(lines) -> dict:
    async for line in lines:
        if line.startswith("data: "):
            return json.loads(line.removeprefix("data: "))
    raise AssertionError("no frame")


async def test_a_reader_that_goes_takes_the_child_with_it(tmp_path, test_config_dir, pids):
    async with _serving(tmp_path, test_config_dir) as (app, _, _, port, _, headers), httpx.AsyncClient() as client:
        async with client.stream("GET", _url(port, "quiet"), headers=headers, timeout=10) as response:
            assert (await _first(response.aiter_lines()))["type"] == "lines"
            (pid,) = pids()
            assert _alive(pid)

        await _until(lambda: not _alive(pid) and app.log_follows.count() == 0)


async def test_a_revoked_key_ends_a_quiet_follow(tmp_path, test_config_dir, pids):
    async with _serving(tmp_path, test_config_dir) as (app, _, _, port, row, headers), httpx.AsyncClient() as client:
        async with client.stream("GET", _url(port, "quiet"), headers=headers, timeout=10) as response:
            lines = response.aiter_lines()
            await _first(lines)
            await app.services.api_keys.revoke(row.id)
            async with asyncio.timeout(5):
                rest = [line async for line in lines]

        assert not any('"ended"' in line for line in rest)
        await _until(lambda: not _alive(pids()[0]))


async def test_a_stop_does_not_wait_for_an_open_follow(tmp_path, test_config_dir, pids):
    async with _serving(tmp_path, test_config_dir) as (app, server, task, port, _, headers), httpx.AsyncClient() as client:
        async with client.stream("GET", _url(port, "slow-writer"), headers=headers, timeout=10) as response:
            lines = response.aiter_lines()
            await _first(lines)
            started = time.monotonic()
            server.should_exit = True  # what uvicorn's signal handler does
            async for _ in lines:
                pass
        await asyncio.wait_for(task, timeout=10)

    assert time.monotonic() - started < 8
    assert not _alive(pids()[0])


async def test_a_reader_that_does_not_read_costs_a_small_buffer_and_is_told(tmp_path, test_config_dir, pids):
    async with _serving(tmp_path, test_config_dir) as (app, _, _, port, row, headers):
        reader, writer = await asyncio.open_connection("127.0.0.1", port, limit=1024)
        path = _url(port, "chatty").split(str(port), 1)[1]
        writer.write(f"GET {path} HTTP/1.1\r\nHost: test\r\nAuthorization: {headers['Authorization']}\r\n\r\n".encode())
        await writer.drain()
        await _until(lambda: pids() and app.log_follows.count() == 1)
        (follow,) = app.log_follows._open
        await _until(lambda: follow._skipped > 500, 15)
        assert follow._chars <= app.log_follows.buffer_chars

        received = b""
        async with asyncio.timeout(10):
            while b'"skipped"' not in received:
                received += await reader.read(1 << 16)

        # Not reading again, so that the response is stuck in a send: the key still ends the child.
        await app.services.api_keys.revoke(row.id)
        await _until(lambda: not _alive(pids()[0]))
        writer.close()
        await _until(lambda: app.log_follows.count() == 0, 10)


async def test_a_long_tail_of_long_lines_arrives_whole_at_a_reader_that_reads(tmp_path, test_config_dir, pids):
    async with _serving(tmp_path, test_config_dir) as (_, _, _, port, _, headers), httpx.AsyncClient() as client:
        async with client.stream("GET", _url(port, "long-tail"), headers=headers, timeout=10) as response:
            read = 0
            async with asyncio.timeout(20):
                async for line in response.aiter_lines():
                    if line.startswith("data: "):
                        frame = json.loads(line.removeprefix("data: "))
                        assert frame["type"] != "skipped"
                        read += len(frame.get("lines", []))
                    if read >= 1000:
                        break


async def test_no_line_is_sent_after_the_key_is_revoked(tmp_path, test_config_dir, pids):
    async with _serving(tmp_path, test_config_dir) as (app, _, _, port, row, headers), httpx.AsyncClient() as client:
        app.log_follows.check_seconds = 60  # so that only the check before a frame can end it
        async with client.stream("GET", _url(port, "slow-writer"), headers=headers, timeout=10) as response:
            lines = response.aiter_lines()
            await _first(lines)
            await app.services.api_keys.revoke(row.id)
            async with asyncio.timeout(5):
                async for _ in lines:
                    pass

        await _until(lambda: not _alive(pids()[0]))


async def test_app_stop_ends_the_follows_before_the_subprocesses(tmp_path, test_config_dir):
    from seedpod.__main__ import build_server

    config = AppConfig(
        database_url=f"sqlite:///{tmp_path}/order.db", secret_key_dev=Fernet.generate_key().decode(),
        config_dir=test_config_dir, background_tasks=False,
    )
    app = build_server(config, providers={"fake": FakeProvider()})
    await app.start()
    ended_before_the_subprocesses: list[bool] = []

    async def events():
        try:
            yield Progress(phase=LOG_FOLLOW_STARTED)
            await asyncio.Event().wait()
        finally:
            ended_before_the_subprocesses.append(not app.subprocesses._shutting_down)

    async def still_valid() -> bool:
        return True

    follow = app.log_follows.open(1)
    await follow.start(events(), still_valid=still_valid)

    await app.stop()

    assert ended_before_the_subprocesses == [True]
    await follow.stop()
