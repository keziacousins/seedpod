"""The logs that are being followed (DR-0074).

Each follow has a task that reads the provider's stream into a small buffer, and the response takes from
the buffer in batches. So a reader that is slow, or has stopped, costs the buffer and no more: the oldest
lines go, and it is told how many. Ending a follow ends that task, and with it the ``kubectl`` child,
whether or not the response is still waiting to send.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections import deque
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass

from seedpod.providers.contract import LOG_FOLLOW_LINE, LOG_FOLLOW_STARTED, ProviderEvent, Result

__all__ = ["LogFollow", "LogFollows", "LogBatch", "TooManyFollows", "FollowsClosed"]

_log = logging.getLogger(__name__)

# The provider's reason as the reader is told it. "stream_closed" has none: the body ends and the reader
# connects again.
_REASONS = {"container_ended": "log_ended", "pod_gone": "pod_gone", "timeout": "time_limit"}


class TooManyFollows(Exception):
    pass


class FollowsClosed(Exception):
    def __init__(self) -> None:
        super().__init__("Seedpod is stopping")


@dataclass(frozen=True)
class LogBatch:
    """``skipped`` lines were dropped just before ``lines``. ``ended`` is set once, on the last batch:
    "log_ended", "pod_gone" or "time_limit". An empty batch with neither says only that the follow is alive."""

    lines: tuple[str, ...] = ()
    skipped: int = 0
    ended: str | None = None


class LogFollows:
    """All follows of this server, and their limits."""

    def __init__(
        self,
        *,
        max_total: int = 20,
        max_per_key: int = 5,
        check_seconds: float = 15.0,  # the key is checked, and a keepalive is due, this often
        flush_seconds: float = 0.2,
        batch_lines: int = 200,
        batch_chars: int = 1024 * 1024,  # no batch holds more text, but for one line that is longer
        buffer_lines: int = 5000,  # as long as the longest tail
        buffer_chars: int = 2 * 1024 * 1024,
        time_limit_seconds: float = 3600.0,  # then the reader connects again, with a key check of its own
    ) -> None:
        self.max_total = max_total
        self.max_per_key = max_per_key
        self.check_seconds = check_seconds
        self.flush_seconds = flush_seconds
        self.batch_lines = batch_lines
        self.batch_chars = batch_chars
        self.buffer_lines = buffer_lines
        self.buffer_chars = buffer_chars
        self.time_limit_seconds = time_limit_seconds
        self._open: set[LogFollow] = set()
        self._closed = False

    def count(self) -> int:
        return len(self._open)

    def open(self, key_id: int) -> LogFollow:
        """Take a place for one follow. The caller must ``stop()`` what it gets, on every path."""
        if self._closed:
            raise FollowsClosed
        if len(self._open) >= self.max_total:
            raise TooManyFollows(f"{self.max_total} logs are being followed already. That is the most for this server.")
        if sum(follow.key_id == key_id for follow in self._open) >= self.max_per_key:
            raise TooManyFollows(f"This key follows {self.max_per_key} logs already. That is the most for one key.")
        follow = LogFollow(self, key_id)
        self._open.add(follow)
        return follow

    def release(self, follow: LogFollow) -> None:
        self._open.discard(follow)

    async def close(self) -> None:
        """A stop of the server: end every follow, and wait until their children are gone."""
        self._closed = True
        follows = list(self._open)
        for follow in follows:
            follow.end()
        await asyncio.gather(*(follow.wait() for follow in follows))


class LogFollow:
    def __init__(self, owner: LogFollows, key_id: int) -> None:
        self.key_id = key_id
        self._owner = owner
        self._lines: deque[str] = deque()
        self._chars = 0
        self._skipped = 0
        self._reason: str | None = None
        self._over = False  # the provider's stream is finished: nothing more is added
        self._ended = False  # ``end()``: nothing more is sent either
        self._wake = asyncio.Event()
        self._flushed = 0.0
        self._pump: asyncio.Task | None = None
        self._watch: asyncio.Task | None = None
        self._expiry: asyncio.TimerHandle | None = None

    async def start(
        self, events: AsyncIterator[ProviderEvent], *, still_valid: Callable[[], Awaitable[bool]]
    ) -> None:
        """Returns once the log is being followed. Raises the provider's error if it cannot be, and
        ``FollowsClosed`` if the follow was ended first."""
        if self._ended:
            raise FollowsClosed
        started: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
        self._pump = asyncio.create_task(self._read(events, started))
        self._pump.add_done_callback(self._finished)
        self._watch = asyncio.create_task(self._check(still_valid))
        # A pump that is cancelled before its first step never says a word.
        await asyncio.wait((started, self._pump), return_when=asyncio.FIRST_COMPLETED)
        if not started.done() or not started.result():
            raise FollowsClosed

    def _finished(self, _: asyncio.Task) -> None:
        """The child is gone, so the place is free, although the response may still be sending. A reader that
        takes what is left does so at once; for one that does not, it is dropped."""
        self._owner.release(self)
        if not self._ended:
            self._expiry = asyncio.get_running_loop().call_later(self._owner.check_seconds, self.end)

    async def _read(self, events: AsyncIterator[ProviderEvent], started: asyncio.Future[bool]) -> None:
        try:
            async with contextlib.aclosing(events):
                async for event in events:
                    if isinstance(event, Result):
                        self._reason = _REASONS.get(event.value.reason)
                    elif event.phase == LOG_FOLLOW_STARTED:
                        started.set_result(True)
                    elif event.phase == LOG_FOLLOW_LINE:
                        self._add(str(event.data["line"]))
        except Exception as exc:
            if started.done():
                # The response has begun. It ends with no ``ended`` frame, and the reader connects again.
                _log.warning("a followed log stopped: %s", exc)
            else:
                started.set_exception(exc)
        finally:
            self._over = True
            self._wake.set()
            if not started.done():
                started.set_result(False)

    async def _check(self, still_valid: Callable[[], Awaitable[bool]]) -> None:
        """The key is checked here too, because a response that cannot send gets to no check of its own."""
        while not self._over:
            await asyncio.sleep(self._owner.check_seconds)
            try:
                valid = await still_valid()
            except Exception:
                _log.warning("cannot check the key of a followed log; ending it", exc_info=True)
                valid = False
            if not valid:
                self.end()
                return

    def _add(self, line: str) -> None:
        if self._ended:
            return
        self._lines.append(line)
        self._chars += len(line)
        while len(self._lines) > self._owner.buffer_lines or self._chars > self._owner.buffer_chars:
            self._chars -= len(self._lines.popleft())
            self._skipped += 1
        self._wake.set()

    async def _woken(self, seconds: float) -> None:
        self._wake.clear()
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self._wake.wait(), timeout=seconds)

    async def next(self) -> LogBatch | None:
        """The next batch, or ``None`` when the response must end with nothing more to say."""
        owner = self._owner
        loop = asyncio.get_running_loop()
        if not self._lines and not self._over:
            await self._woken(owner.check_seconds)
        due = self._flushed + owner.flush_seconds
        while (
            self._lines
            and len(self._lines) < owner.batch_lines
            and self._chars < owner.batch_chars
            and not self._over
            and loop.time() < due
        ):
            await self._woken(due - loop.time())
        if self._ended:
            return None
        self._flushed = loop.time()
        taken, size = [], 0
        while self._lines and len(taken) < owner.batch_lines:
            if taken and size + len(self._lines[0]) > owner.batch_chars:
                break
            taken.append(self._lines.popleft())
            size += len(taken[-1])
        lines = tuple(taken)
        self._chars -= size
        skipped, self._skipped = self._skipped, 0
        done = self._over and not self._lines
        if done and self._reason is None and not lines and not skipped:
            return None
        return LogBatch(lines, skipped, self._reason if done else None)

    def end(self) -> None:
        """Stop reading now, send nothing more and drop what is buffered. Safe to call again."""
        if self._ended:
            return
        self._ended = True
        self._lines.clear()
        self._chars = self._skipped = 0
        if self._expiry is not None:
            self._expiry.cancel()
        for task in (self._pump, self._watch):
            if task is not None:
                task.cancel()  # once only: a second cancel would cut the child's cleanup short
        self._wake.set()

    async def wait(self) -> None:
        tasks = [task for task in (self._pump, self._watch) if task is not None]
        if tasks:
            await asyncio.wait(tasks)

    async def stop(self) -> None:
        self.end()
        try:
            await self.wait()
        finally:
            self._owner.release(self)
