"""The followed logs of a server (DR-0074): their limits, the buffer, and how each one ends."""

from __future__ import annotations

import asyncio

import pytest

from seedpod.core.errors import ErrorCode, PermanentError
from seedpod.providers.contract import (
    LOG_FOLLOW_LINE,
    LOG_FOLLOW_STARTED,
    LogFollowEnded,
    Progress,
    Result,
)
from seedpod.runtime.log_follow import FollowsClosed, LogBatch, LogFollows, TooManyFollows


class Stream:
    """A provider stream that a test writes to. ``closed`` says that its cleanup ran."""

    def __init__(self, *lines: str, end: str | None = None, hold: bool = True, fail: Exception | None = None) -> None:
        self.lines, self.end, self.hold, self.fail = lines, end, hold, fail
        self.closed = False
        self.more: asyncio.Queue[str] = asyncio.Queue()

    async def events(self):
        try:
            if self.fail:
                raise self.fail
            yield Progress(phase=LOG_FOLLOW_STARTED)
            for line in self.lines:
                yield Progress(phase=LOG_FOLLOW_LINE, data={"line": line})
            if self.end:
                yield Result(LogFollowEnded(reason=self.end))
                return
            while self.hold:
                yield Progress(phase=LOG_FOLLOW_LINE, data={"line": await self.more.get()})
        finally:
            self.closed = True


async def _yes() -> bool:
    return True


async def _started(follows: LogFollows, stream: Stream, *, still_valid=_yes, key: int = 1):
    follow = follows.open(key)
    await follow.start(stream.events(), still_valid=still_valid)
    return follow


@pytest.mark.parametrize(("reason", "said"), [("stream_ended", "log_ended"), ("timeout", "time_limit")])
async def test_the_lines_then_why_it_ended(reason, said):
    follow = await _started(LogFollows(), Stream("a", "b", end=reason))

    assert await follow.next() == LogBatch(("a", "b"), 0, said)
    await follow.stop()


async def test_lines_go_in_batches_and_a_quiet_follow_gives_an_empty_one():
    follows = LogFollows(batch_lines=2, check_seconds=0.05)
    stream = Stream("a", "b", "c")
    follow = await _started(follows, stream)

    assert (await follow.next()).lines == ("a", "b")
    assert (await follow.next()).lines == ("c",)
    assert await follow.next() == LogBatch()  # keepalive
    await follow.stop()
    assert stream.closed and follows.count() == 0


@pytest.mark.parametrize("bound", [{"buffer_lines": 3}, {"buffer_chars": 3}])
async def test_a_reader_that_is_behind_loses_the_oldest_lines_and_is_told_how_many(bound):
    follow = await _started(LogFollows(**bound), Stream(*"abcdefgh", end="stream_ended"))
    await asyncio.sleep(0.01)  # everything has arrived, and nothing was read

    assert await follow.next() == LogBatch(("f", "g", "h"), 5, "log_ended")
    await follow.stop()


async def test_the_limits_for_one_key_and_for_the_server():
    follows = LogFollows(max_total=3, max_per_key=2)
    first, _ = follows.open(1), follows.open(1)
    with pytest.raises(TooManyFollows, match="for one key"):
        follows.open(1)
    follows.open(2)
    with pytest.raises(TooManyFollows, match="for this server"):
        follows.open(3)

    await first.stop()
    follows.open(3)  # its place is free again


async def test_a_key_that_stops_working_ends_the_child_although_nobody_reads():
    valid = True

    async def still_valid() -> bool:
        return valid

    stream = Stream("a")
    follow = await _started(LogFollows(check_seconds=0.02), stream, still_valid=still_valid)
    valid = False
    async with asyncio.timeout(2):
        await follow.wait()

    assert stream.closed
    assert await follow.next() is None  # and what was buffered is not sent
    await follow.stop()


async def test_close_ends_every_follow_and_takes_no_new_one():
    follows = LogFollows()
    stream = Stream()
    follow = await _started(follows, stream)
    reading = asyncio.ensure_future(follow.next())
    await asyncio.sleep(0.01)

    await follows.close()

    assert stream.closed and await reading is None
    with pytest.raises(FollowsClosed):
        follows.open(1)


async def test_what_fails_before_the_start_is_raised():
    follows = LogFollows()
    error = PermanentError("no", code=ErrorCode.AUTH, provider="kubectl", command="follow_pod_logs")
    follow = follows.open(1)

    with pytest.raises(PermanentError):
        await follow.start(Stream(fail=error).events(), still_valid=_yes)
    await follow.stop()
    assert follows.count() == 0


async def test_a_failure_after_the_start_sends_what_it_has_and_no_reason():
    class Broken(Stream):
        async def events(self):
            yield Progress(phase=LOG_FOLLOW_STARTED)
            yield Progress(phase=LOG_FOLLOW_LINE, data={"line": "a"})
            raise OSError("lost")

    follow = await _started(LogFollows(), Broken())

    assert await follow.next() == LogBatch(("a",))
    assert await follow.next() is None
    await follow.stop()
