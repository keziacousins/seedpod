"""seedpod/runtime/subprocess_manager.py — Round-4 runtime spine, per
docs/decisions/DR-0005-detached-launch-transport.md (RATIFIED). Owns every concrete
subprocess-spawning class in v2: the tracked-process registry and the two
``SubprocessRunner`` (``seedpod/providers/contract.py`` §5.4) transports built on top
of it.

Three classes, one module (DR-0005's "one module owns all spawn code; no
package-layout change"):

- ``SubprocessManager`` — salvaged from ``reference-code/seedpod/seedpod/core/
  subprocess_manager.py``'s ``SubprocessManager`` class (register/unregister,
  cluster-scoped ``terminate_for_cluster``, ``shutdown(timeout)`` terminate→kill
  escalation), minus the module-level global singleton
  (``get_subprocess_manager``/``_subprocess_manager`` — the composition root now owns
  the one instance and injects it everywhere, matching this tree's DI discipline).
  Structurally satisfies ``seedpod/engine/step.py``'s ``SubprocessManagerLike``
  Protocol (``register(process, *, cluster_id=None)`` / ``unregister(process)``) with
  the SAME method shapes — that Protocol and this class were designed as one seam, so
  a ``SubprocessManager`` instance is what the composition root hands
  ``StepServices.subprocess_manager``. It is deliberately NOT also a
  ``SubprocessRunner``: that protocol's ``run()``/``stream()`` take ``argv`` and spawn
  a NEW process, the opposite shape from registering a process the caller already
  spawned (``StepContext.run_subprocess`` spawns its own child directly and only asks
  this registry to track it) — the two protocols do not align and are not meant to,
  per DR-0005's "check if one class satisfies both shapes" instruction.

- ``TrackedSubprocessRunner`` — the default ``SubprocessRunner`` transport behind
  every provider (§5.4's injected-transport construction contract). One bounded
  attempt per ``run()`` call: no internal retry/sleep (H4-H6, the engine's
  ``Schedule`` owns retry). Registers the child with an injected ``SubprocessManager``
  for its duration; process-group SIGTERM→SIGKILL escalation on ``asyncio`` task
  cancellation (H16 — the same escalation shape as ``engine/step.py``'s
  ``StepContext._kill_group``, generalized here for the transport seam) and on
  ``timeout`` expiry. Never raises for a clean non-zero exit; ``FileNotFoundError`` at
  spawn → ``binary_missing=True``; wall-clock ``timeout`` → ``timed_out=True`` (both
  flagged on the returned ``SubprocessResult``, never as exceptions — contract.py
  §5.4's "single ``classify_subprocess`` call downstream handles every case
  uniformly"). ``stream()`` backs the one natively-streaming command
  (``KubeWatchPods``): a cancellation-safe (non-generator — see
  ``_ProcessLineIterator``, mirroring ``tests/conformance/fake_kubectl.py``'s own
  justification) line iterator over the child's stdout, with the terminate→kill
  escalation and final stderr harvest happening in ``__aexit__`` on every exit path
  (normal end, cancellation, or exception) per the protocol's own docstring.

- ``DetachedLaunchRunner`` — DR-0005 verbatim. Wraps an ``inner: SubprocessRunner``
  with ``launch_prefixes: tuple[tuple[str, ...], ...]``; an argv whose
  ``(basename(argv[0]), *argv[1:])`` head matches a prefix is spawned with v1's
  detached semantics EXACTLY (``reference-code/seedpod/seedpod/providers/
  _tart_cli.py:220-253`` ``run_detached``): stdio → DEVNULL ×3,
  ``start_new_session=True``, never awaited, NEVER registered with
  ``SubprocessManager``, and the call returns
  ``SubprocessResult(returncode=0, stdout=b"", stderr=b"")`` immediately after a
  successful spawn. ``FileNotFoundError`` at spawn → ``binary_missing=True``. Every
  non-matching argv delegates to ``inner`` untouched (``run()`` AND ``stream()`` —
  nothing about a detached VM launch changes how, say, a kubectl watch is
  transported).

  **Blast radius (DR-0005, binding — quoted, not paraphrased): "the prefix match
  applies only to argv this transport is about to spawn for the tart provider — it is
  a spawn-mode selector, never a process-table scan. Nothing in this design signals,
  enumerates, or matches EXISTING processes by name." This module contains NO
  process-scanning or kill-by-name code anywhere — ``SubprocessManager`` only ever
  touches handles it was handed via ``register()``, and ``DetachedLaunchRunner`` only
  ever touches argv it is about to spawn itself.**

Composition-root wiring (DR-0005's "Wiring" section, not this module's concern to
enforce): one shared ``SubprocessManager`` backs both ``StepServices.subprocess_manager``
and every provider's ``TrackedSubprocessRunner``; only the tart provider's transport is
additionally wrapped, ``DetachedLaunchRunner(tracked, launch_prefixes=(("tart", "run"),))``.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import signal
from collections import defaultdict
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import TYPE_CHECKING

from seedpod.providers.contract import SubprocessResult

if TYPE_CHECKING:
    from seedpod.providers.contract import LineStream, SubprocessRunner

__all__ = ["SubprocessManager", "TrackedSubprocessRunner", "DetachedLaunchRunner"]

logger = logging.getLogger(__name__)

# Escalation grace period between process-group SIGTERM and SIGKILL, shared by
# TrackedSubprocessRunner's cancel/timeout kill path and SubprocessManager.shutdown's
# per-process kill path. Matches engine/step.py's StepContext._kill_group's 10.0s.
_KILL_GRACE_S = 10.0
_READ_CHUNK = 16 * 1024  # one read of a limited run (``max_output_bytes``)
_STDERR_LIMIT_BYTES = 16 * 1024  # stderr's share of a limited run, and what is kept of a stream's stderr


class SubprocessManager:
    """Registry of live subprocesses, salvaged from
    ``reference-code/seedpod/seedpod/core/subprocess_manager.py``'s
    ``SubprocessManager`` class verbatim minus the module-level global singleton
    (``get_subprocess_manager()``/``create_tracked_subprocess()`` die here — the
    composition root constructs the one instance and injects it, this tree's DI
    discipline). ``shutdown()``/``terminate_for_cluster()`` use the SAME
    per-process ``terminate()``→``kill()`` escalation v1 used (not a process-group
    kill — that is ``TrackedSubprocessRunner``'s own H16 responsibility for the
    children IT spawns with ``start_new_session=True``; this registry tracks
    whatever ``asyncio.subprocess.Process`` handle a caller hands it and does not
    assume group leadership)."""

    def __init__(self) -> None:
        self._active: set[asyncio.subprocess.Process] = set()
        self._cluster_processes: dict[str, set[asyncio.subprocess.Process]] = defaultdict(set)
        self._process_cluster: dict[asyncio.subprocess.Process, str] = {}
        self._shutting_down = False
        # Serializes concurrent shutdown() calls, v1 parity (reference-code/seedpod/seedpod/
        # core/subprocess_manager.py:33 `self._lock`) -- dropped in an earlier draft without
        # comment; restored so two callers racing App.stop() can't double-sweep.
        self._shutdown_lock = asyncio.Lock()

    def register(self, process: asyncio.subprocess.Process, *, cluster_id: str | None = None) -> None:
        """Register an active subprocess for tracking, optionally associated with a
        cluster. A no-op once ``shutdown()`` has started (v1 parity: nothing spawned
        during shutdown gets tracked, since shutdown already swept everything it
        knew about at the moment it started)."""
        if self._shutting_down:
            return
        self._active.add(process)
        if cluster_id is not None:
            self._cluster_processes[cluster_id].add(process)
            self._process_cluster[process] = cluster_id

    def unregister(self, process: asyncio.subprocess.Process) -> None:
        """Remove a subprocess from tracking (called when the process completes
        normally, or from the owning caller's ``finally``)."""
        self._active.discard(process)
        cluster_id = self._process_cluster.pop(process, None)
        if cluster_id is not None:
            bucket = self._cluster_processes.get(cluster_id)
            if bucket is not None:
                bucket.discard(process)
                if not bucket:
                    del self._cluster_processes[cluster_id]

    def active_count(self) -> int:
        return len(self._active)

    def cluster_process_count(self, cluster_id: str) -> int:
        return len(self._cluster_processes.get(cluster_id, ()))

    async def terminate_for_cluster(self, cluster_id: str, *, timeout: float = 5.0) -> int:
        """Terminate every subprocess registered for ``cluster_id`` (targeted
        cancellation, e.g. a deployment cancel). Returns the number of processes
        that were live for this cluster at the start of the call."""
        processes = list(self._cluster_processes.get(cluster_id, ()))
        if processes:
            await self._terminate_then_kill(processes, timeout)
        return len(processes)

    async def shutdown(self, timeout: float = 5.0) -> None:
        """Gracefully terminate every tracked subprocess: SIGTERM all, wait up to
        ``timeout``, SIGKILL whatever is still alive, wait up to a further 2s. Marks
        this manager shut down so any late ``register()`` is a no-op. Serialized by
        ``self._shutdown_lock`` (v1 parity) so concurrent ``App.stop()``-triggered
        calls sweep once, not twice."""
        async with self._shutdown_lock:
            self._shutting_down = True
            processes = list(self._active)
            if processes:
                await self._terminate_then_kill(processes, timeout)
            self._active.clear()
            self._cluster_processes.clear()
            self._process_cluster.clear()

    async def _terminate_then_kill(self, processes: list[asyncio.subprocess.Process], timeout: float) -> None:
        """SIGTERM every live process, wait, SIGKILL survivors. v1 parity
        (reference-code/seedpod/seedpod/core/subprocess_manager.py:74-104): a
        per-process ``except Exception`` warns and continues the sweep rather than
        letting one unexpected failure abort termination of the rest of the batch."""
        for process in processes:
            if process.returncode is None:
                try:
                    process.terminate()
                except ProcessLookupError:
                    pass
                except Exception:
                    logger.warning("error sending SIGTERM to pid %s", process.pid, exc_info=True)
        try:
            await asyncio.wait_for(self._wait_all(processes), timeout=timeout)
            return
        except TimeoutError:
            pass
        for process in processes:
            if process.returncode is None:
                try:
                    process.kill()
                except ProcessLookupError:
                    pass
                except Exception:
                    logger.warning("error sending SIGKILL to pid %s", process.pid, exc_info=True)
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self._wait_all(processes), timeout=2.0)

    @staticmethod
    async def _wait_all(processes: list[asyncio.subprocess.Process]) -> None:
        pending = [p.wait() for p in processes if p.returncode is None]
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)


class _ProcessLineIterator:
    """Cancellation-safe async iterator over a subprocess's stdout: an ordinary class
    backed by persistent state, NOT an async generator. Per ``contract.py``'s
    ``SubprocessRunner.stream`` docstring cancellation-safety note (and
    ``tests/conformance/fake_kubectl.py``'s own identical justification): a suspended
    generator frame is permanently closed by cancellation, so a later ``__anext__``
    would wrongly raise ``StopAsyncIteration`` instead of resuming. Each call here is
    an independent ``readline()`` against ``asyncio.StreamReader``'s own buffer, which
    outlives any single cancelled read.

    With ``max_line_bytes`` (DR-0074) it splits the lines itself: ``readline()`` fails on a line longer
    than the reader's limit, and a log may have a line with no end."""

    def __init__(
        self, process: asyncio.subprocess.Process, stderr: asyncio.Task[bytes], max_line_bytes: int | None
    ) -> None:
        assert process.stdout is not None
        self._process = process
        self._stdout = process.stdout
        self._stderr = stderr
        self._max = max_line_bytes
        self._buffer = bytearray()
        self._dropping = False  # inside the rest of a line that was too long

    def __aiter__(self) -> _ProcessLineIterator:
        return self

    async def __anext__(self) -> bytes:
        line = await (self._stdout.readline() if self._max is None else self._bounded_line(self._max))
        if not line:
            raise StopAsyncIteration
        return line

    async def _bounded_line(self, limit: int) -> bytes:
        while True:
            end = self._buffer.find(b"\n")
            if self._dropping:
                if end >= 0:
                    del self._buffer[: end + 1]
                    self._dropping = False
                    continue
                self._buffer.clear()
            elif end >= 0 and end <= limit:
                line = bytes(self._buffer[: end + 1])
                del self._buffer[: end + 1]
                return line
            elif len(self._buffer) > limit:
                line = bytes(self._buffer[: limit + 1])
                del self._buffer[: limit + 1]
                self._dropping = True
                return line
            chunk = await self._stdout.read(_READ_CHUNK)  # the one await: a cancelled read loses nothing
            if not chunk:
                line = b"" if self._dropping else bytes(self._buffer)
                self._buffer.clear()
                return line
            self._buffer += chunk

    async def outcome(self) -> SubprocessResult:
        returncode = await self._process.wait()
        return SubprocessResult(returncode=returncode, stdout=b"", stderr=await asyncio.shield(self._stderr))


async def _tail_of(stream: asyncio.StreamReader) -> bytes:
    """Read to the end, and keep the last part: where a command says why it stopped."""
    kept = bytearray()
    while chunk := await stream.read(_READ_CHUNK):
        kept += chunk
        del kept[:-_STDERR_LIMIT_BYTES]
    return bytes(kept)


async def _discard(stream: asyncio.StreamReader) -> None:
    while await stream.read(_READ_CHUNK):
        pass


class TrackedSubprocessRunner:
    """The default ``SubprocessRunner`` (``seedpod/providers/contract.py`` §5.4)
    transport: registers every child it spawns with the injected
    ``SubprocessManager`` for the child's duration, process-group SIGTERM→SIGKILL on
    cancellation or timeout (H16), never raises for a clean non-zero exit."""

    def __init__(self, manager: SubprocessManager) -> None:
        self._manager = manager

    async def run(
        self,
        argv: Sequence[str],
        *,
        stdin: bytes | None = None,
        env: Mapping[str, str] | None = None,
        timeout: float | None = None,
        cluster_id: str | None = None,
        max_output_bytes: int | None = None,
    ) -> SubprocessResult:
        merged_env = {**os.environ, **env} if env else None
        try:
            process = await asyncio.create_subprocess_exec(
                *argv,
                stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=merged_env,
                start_new_session=True,  # own process group; pgid == pid (H16 group kill)
            )
        except FileNotFoundError:
            return SubprocessResult(returncode=0, stdout=b"", stderr=b"", binary_missing=True)

        self._manager.register(process, cluster_id=cluster_id)
        try:
            if max_output_bytes is not None:
                return await self._run_limited(process, stdin, timeout, max_output_bytes)
            try:
                stdout, stderr = await asyncio.wait_for(process.communicate(stdin), timeout=timeout)
            except TimeoutError:
                await self._kill_group(process)
                return SubprocessResult(returncode=1, stdout=b"", stderr=b"", timed_out=True)
            except asyncio.CancelledError:
                await self._kill_group(process)
                raise
            assert process.returncode is not None
            return SubprocessResult(returncode=process.returncode, stdout=stdout, stderr=stderr)
        finally:
            self._manager.unregister(process)

    async def _run_limited(
        self, process: asyncio.subprocess.Process, stdin: bytes | None, timeout: float | None, limit: int
    ) -> SubprocessResult:
        """``run`` with ``max_output_bytes`` (DR-0063). stdout and stderr are read a chunk at a time into buffers
        that never pass their cap (the rest is read and dropped, a chunk at a time), and the first to pass it kills the child's process group: a VM or a kubelet
        that sends 400 MB is never held in memory. A timeout and a cancellation kill the group as in ``run``."""
        assert process.stdout is not None and process.stderr is not None
        out, err = bytearray(), bytearray()
        over = asyncio.Event()

        async def pump(stream: asyncio.StreamReader, buffer: bytearray, cap: int) -> None:
            while True:
                chunk = await stream.read(_READ_CHUNK)
                if not chunk:
                    return
                room = cap - len(buffer)
                buffer += chunk[:room]
                if len(chunk) > room:
                    # Over: the main task kills the child at once. Keep reading, and throw the bytes away,
                    # so the pipe reaches EOF when the child dies (asyncio's `Process.wait()` does not
                    # return while a pipe it owns is paused with data in it).
                    over.set()

        async def feed() -> None:
            assert process.stdin is not None
            with contextlib.suppress(BrokenPipeError, ConnectionResetError):
                process.stdin.write(stdin or b"")
                await process.stdin.drain()
            with contextlib.suppress(BrokenPipeError, ConnectionResetError, OSError):
                process.stdin.close()

        work = [
            asyncio.ensure_future(pump(process.stdout, out, limit)),
            asyncio.ensure_future(pump(process.stderr, err, min(limit, _STDERR_LIMIT_BYTES))),
            asyncio.ensure_future(process.wait()),
        ]
        if stdin is not None:
            work.append(asyncio.ensure_future(feed()))
        finished = asyncio.ensure_future(asyncio.wait(work))
        tripped = asyncio.ensure_future(over.wait())
        try:
            await asyncio.wait({finished, tripped}, timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
            if finished.done() and not over.is_set():
                assert process.returncode is not None
                return SubprocessResult(returncode=process.returncode, stdout=bytes(out), stderr=bytes(err))
            await self._kill_group(process)
            if over.is_set():
                return SubprocessResult(
                    returncode=process.returncode or 1, stdout=bytes(out), stderr=bytes(err), output_limit_exceeded=True
                )
            return SubprocessResult(returncode=1, stdout=b"", stderr=b"", timed_out=True)
        except asyncio.CancelledError:
            await self._kill_group(process)
            raise
        finally:
            for task in (*work, finished, tripped):
                task.cancel()
            await asyncio.gather(*work, finished, tripped, return_exceptions=True)

    def stream(
        self,
        argv: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        cluster_id: str | None = None,
        max_line_bytes: int | None = None,
    ) -> AbstractAsyncContextManager[LineStream]:
        return self._stream(argv, env=env, cluster_id=cluster_id, max_line_bytes=max_line_bytes)

    @asynccontextmanager
    async def _stream(
        self,
        argv: Sequence[str],
        *,
        env: Mapping[str, str] | None,
        cluster_id: str | None,
        max_line_bytes: int | None,
    ) -> AsyncIterator[_ProcessLineIterator]:
        merged_env = {**os.environ, **env} if env else None
        process = await asyncio.create_subprocess_exec(
            *argv,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=merged_env,
            start_new_session=True,
        )
        self._manager.register(process, cluster_id=cluster_id)
        assert process.stdout is not None and process.stderr is not None
        # Read as it comes: a child whose stderr pipe is full stops writing its output too.
        stderr = asyncio.ensure_future(_tail_of(process.stderr))
        try:
            yield _ProcessLineIterator(process, stderr, max_line_bytes)
        finally:
            # terminate->kill escalation + final stderr harvest, every exit path
            # (normal end, cancellation, exception) -- contract.py's stream() docstring.
            # v1 harvested stream stderr specifically to log it at watch end
            # (reference-code/seedpod/seedpod/providers/kubernetes.py:1157-1163); logged
            # here too so the diagnostic isn't silently dropped.
            # stdout is read to its end while the child dies: `Process.wait()` does not return while a
            # pipe is paused with data in it, and a child that writes fast leaves one so.
            rest = asyncio.ensure_future(_discard(process.stdout))
            try:
                await self._kill_group(process)
                with contextlib.suppress(Exception):
                    await rest
                    stderr_output = await stderr
                    if stderr_output:
                        logger.info(
                            "stream(%s) ended, stderr: %r",
                            argv[0] if argv else "?",
                            stderr_output[-200:],
                        )
            finally:
                rest.cancel()
                stderr.cancel()
                self._manager.unregister(process)

    async def _kill_group(self, process: asyncio.subprocess.Process) -> None:
        """H16: SIGTERM the process group, grace period, SIGKILL escalation. Mirrors
        ``engine/step.py``'s ``StepContext._kill_group`` -- ``start_new_session=True``
        means ``process.pid`` IS the process-group id."""
        pgid = process.pid
        assert pgid is not None
        with contextlib.suppress(ProcessLookupError):
            os.killpg(pgid, signal.SIGTERM)
        try:
            await asyncio.wait_for(process.wait(), timeout=_KILL_GRACE_S)
            return
        except TimeoutError:
            pass
        with contextlib.suppress(ProcessLookupError):
            os.killpg(pgid, signal.SIGKILL)
        await process.wait()


class DetachedLaunchRunner:
    """DR-0005's detached-launch transport wrapper. Constructed with
    ``inner: SubprocessRunner`` (the transport every non-matching argv delegates to
    untouched) and ``launch_prefixes`` -- a tuple of argv-head prefixes; a call whose
    ``(basename(argv[0]), *argv[1:])`` head starts with one of them is spawned with
    v1's detached semantics verbatim (``reference-code/seedpod/seedpod/providers/
    _tart_cli.py:220-253`` ``run_detached``) instead of reaching ``inner`` at all.

    BLAST-RADIUS LAW (DR-0005, binding): this class touches ONLY argv it is about to
    spawn. No process scanning, no kill-by-name, no enumeration of existing processes
    -- anywhere in this class or module."""

    def __init__(self, inner: SubprocessRunner, launch_prefixes: tuple[tuple[str, ...], ...]) -> None:
        self._inner = inner
        self._launch_prefixes = launch_prefixes

    def _matches(self, argv: Sequence[str]) -> bool:
        if not argv:
            return False
        head = (os.path.basename(argv[0]), *argv[1:])
        return any(head[: len(prefix)] == prefix for prefix in self._launch_prefixes)

    async def run(
        self,
        argv: Sequence[str],
        *,
        stdin: bytes | None = None,
        env: Mapping[str, str] | None = None,
        timeout: float | None = None,
        cluster_id: str | None = None,
        max_output_bytes: int | None = None,
    ) -> SubprocessResult:
        if not self._matches(argv):
            if max_output_bytes is None:  # the call every caller made before the limit existed
                return await self._inner.run(argv, stdin=stdin, env=env, timeout=timeout, cluster_id=cluster_id)
            return await self._inner.run(
                argv, stdin=stdin, env=env, timeout=timeout, cluster_id=cluster_id, max_output_bytes=max_output_bytes
            )

        # v1 run_detached, verbatim: stdio -> DEVNULL x3, start_new_session=True,
        # never awaited, never registered with SubprocessManager.
        merged_env = {**os.environ, **env} if env else None
        try:
            await asyncio.create_subprocess_exec(
                *argv,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
                env=merged_env,
                start_new_session=True,
            )
        except FileNotFoundError:
            return SubprocessResult(returncode=0, stdout=b"", stderr=b"", binary_missing=True)
        return SubprocessResult(returncode=0, stdout=b"", stderr=b"")

    def stream(
        self,
        argv: Sequence[str],
        *,
        env: Mapping[str, str] | None = None,
        cluster_id: str | None = None,
        max_line_bytes: int | None = None,
    ) -> AbstractAsyncContextManager[LineStream]:
        # No provider ever detach-launches a streaming command (both are
        # kubectl's); every argv here delegates to inner untouched.
        if max_line_bytes is None:
            return self._inner.stream(argv, env=env, cluster_id=cluster_id)
        return self._inner.stream(argv, env=env, cluster_id=cluster_id, max_line_bytes=max_line_bytes)
