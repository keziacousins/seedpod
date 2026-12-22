"""A followed child process with the real transport (DR-0074): it must be gone when the follow is."""

from __future__ import annotations

import asyncio
import os
import sys

import pytest

from seedpod.runtime.subprocess_manager import SubprocessManager, TrackedSubprocessRunner


def _python(code: str) -> list[str]:
    return [sys.executable, "-c", code]


def _gone(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


async def test_a_child_that_writes_fast_is_gone_when_the_stream_is_left():
    # More than the pipe and its reader hold: the child's end is paused, which `Process.wait()` waits for.
    manager = SubprocessManager()
    code = "import os\nwhile True: os.write(1, b'x' * 100 + b'\\n')"
    async with asyncio.timeout(8):
        async with TrackedSubprocessRunner(manager).stream(_python(code), max_line_bytes=1024) as lines:
            await lines.__anext__()
            await asyncio.sleep(0.5)
    assert manager.active_count() == 0


async def test_cancelling_the_reader_ends_the_child():
    manager = SubprocessManager()
    code = "import os, time\nprint(os.getpid(), flush=True)\ntime.sleep(60)"
    seen: list[int] = []

    async def read() -> None:
        async with TrackedSubprocessRunner(manager).stream(_python(code), max_line_bytes=1024) as lines:
            async for line in lines:
                seen.append(int(line))

    task = asyncio.ensure_future(read())
    async with asyncio.timeout(8):
        while not seen:
            await asyncio.sleep(0.01)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    assert _gone(seen[0]) and manager.active_count() == 0


async def test_an_endless_line_is_held_to_the_limit_and_the_next_line_is_whole():
    code = "import sys\nsys.stdout.write('x' * 5_000_000 + '\\nshort\\nlast'); sys.stderr.write('why\\n'); sys.exit(3)"
    async with TrackedSubprocessRunner(SubprocessManager()).stream(_python(code), max_line_bytes=10) as lines:
        read = [line async for line in lines]
        outcome = await lines.outcome()

    assert read == [b"x" * 11, b"short\n", b"last"]
    assert (outcome.returncode, outcome.stderr) == (3, b"why\n")


async def test_much_on_stderr_does_not_stop_the_output():
    code = "import sys\nsys.stderr.write('e' * 1_000_000); print('done')"
    async with asyncio.timeout(8):
        async with TrackedSubprocessRunner(SubprocessManager()).stream(_python(code), max_line_bytes=100) as lines:
            read = [line async for line in lines]
            outcome = await lines.outcome()

    assert read == [b"done\n"]
    assert len(outcome.stderr) == 16 * 1024
