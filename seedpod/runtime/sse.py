"""``SSEHub`` -- in-memory pub/sub for Server-Sent Events, factory-constructed (no
module global; docs/design/coherence-review.md §2 glossary: ``SSEHub`` lives at
``runtime/sse.py``, topics ``cluster_state_changed``, ``deployment_status_changed``,
``workflow_progress``, ``job_*``).

Salvaged from ``reference-code/seedpod/seedpod/core/sse_manager.py``'s
``SSEConnection``/``SSEManager`` (v1 has no ``SSEHub`` type -- this module is that
pair collapsed behind the v2 shape, per this component's build task). Three things
are salvaged at different fidelities:

**The pub/sub shape (loosely salvaged, deliberately changed).** v1's
``SSEConnection.queue`` is a bare, unbounded ``asyncio.Queue()`` (sse_manager.py:24)
fed by ``await queue.put(...)`` (sse_manager.py:29) -- a slow/dead consumer lets the
queue, and therefore process memory, grow without bound. This module bounds every
per-subscriber queue. A subscriber that is ``queue_size`` events behind is dropped: it
gets what is queued, then ``None``, which ends its stream (DR-0072). The browser connects
again and the pages read their data again. Skipping events instead would leave a page
wrong with nothing to say so. ``broadcast()`` never blocks and never raises.

**Per-connection environment scoping (DR-0010, amended by DR-0072).**
``subscribe(environment=...)`` records the authenticated key's scope (``None`` and
``"all"`` = unscoped) and ``broadcast(type, data, environment=...)`` accepts the event's
origin environment (``Notify.environment``, threaded through by the drain-side effect
executor). The rule is the REST one, ``core/environment_scope.py``: an unscoped
connection gets everything, a scoped one only events of its own environment. An event
with no environment goes to unscoped connections only, because nobody knows whose it is.
v1's filter (``sse_manager.py:85``) let such an event through to everyone.
``server_shutdown`` is about no resource, so ``close()`` sends it past the filter.

**The shutdown dance (salvaged VERBATIM).** ``close()``
below is ``SSEManager.shutdown()`` (sse_manager.py:165-215), same order of operations,
same reasoning: queue the ``server_shutdown`` message to every subscriber *before*
flipping the closed flag (sse_manager.py:188-205, comment preserved below), because
flipping the flag first would let a generator that polls it between iterations exit
before ever dequeuing the shutdown message it was supposed to deliver. That ordering is
what breaks the uvicorn/SSE deadlock this method exists for: uvicorn's graceful shutdown
waits for in-flight response generators to finish, but an ``EventSource`` generator with
nothing else queued blocks forever on ``queue.get()`` unless something wakes it; queuing
``server_shutdown`` first guarantees every generator wakes with a real message to yield
and a reason to stop, and the ``grace_period`` sleep (sse_manager.py:207-209) gives it
time to actually flush that message to the client before this hub drops the subscriber.
UI-contract §2/obligation 2 depends on the client actually receiving this message (it
switches the client's reconnect backoff to a fixed 15s delay), so it is queued even for
a subscriber that is at its bound. ``seedpod/__main__.py`` calls ``close()`` when the stop
signal arrives, before uvicorn waits for open connections; ``App.stop()`` calls it again,
which does nothing (DR-0072). A stream that opens after that gets the message at once.

**Envelope (obligation 4).** ``broadcast()`` wraps every event in
``{type, data: {...}, timestamp}``, timestamp via the injected ``Clock`` (never
``datetime.utcnow()`` -- v1's ``SSEConnection.send_event``, sse_manager.py:32, is the
naive-UTC-timestamp gotcha ``seedpod/core/clock.py`` exists to retire).

**Payload law (obligation 1) -- NOTE FOR THE EFFECT-EXECUTOR COMPONENT.** UI-contract
obligation 1 pins that ``deployment_status_changed`` payloads MUST carry
``deployment_id``, ``cluster_id``, ``old_status``, ``new_status`` (DeploymentDetail.jsx
filters on ``deployment_id``; its absence silently stops live-updating). This hub is
payload-agnostic by design -- it broadcasts whatever ``data`` mapping it is given,
unchanged, into the envelope's ``data`` key. Payload CONSTRUCTION (assembling that
shape from a ``Notify`` effect drained off ``effects_outbox``) is the effect
executor's responsibility, not this module's; obligation 1 binds that component, not
this one.

**Topics are plain strings, no allowlist.** v1 never validated ``event_type`` against
a fixed set (``SSEManager.broadcast``, sse_manager.py:72-97, takes any string) --
this hub follows suit. The glossary/obligation-5 topic set (``cluster_state_changed``,
``deployment_status_changed``, ``workflow_progress``, ``job_started``,
``job_completed``, ``job_failed``, ``pod_status_changed``,
``snapshot_restore_completed``, ``reconciliation_skipped``, ``server_shutdown``) is
documentation of what callers are expected to send, not something this module
enforces.

**Keepalives are out of scope here.** UI-contract obligation 2 (SSE keepalives
<= 120s apart) is Round 6's events-router job (the component that actually holds the
``EventSource`` response open and reads this hub's per-subscriber queue) -- this hub
only publishes and queues; it has no request/response lifecycle to keep alive.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from seedpod.core.clock import Clock
from seedpod.core.environment_scope import ALL_ENVIRONMENTS, environment_admits

__all__ = ["SSEHub"]

_log = logging.getLogger(__name__)

_DEFAULT_QUEUE_SIZE = 100  # per-subscriber bound -- see module docstring


@dataclass(frozen=True, slots=True)
class _Subscriber:
    """A registered connection: its queue plus the authenticated key's environment."""

    queue: asyncio.Queue[dict[str, Any] | None]  # ``None`` ends the stream
    environment: str


class SSEHub:
    """``SSEHub(clock, queue_size=100)`` -- in-memory pub/sub, factory-constructed
    (no module global; the composition root owns the one instance and threads it to
    every collaborator that needs to publish or subscribe)."""

    def __init__(self, clock: Clock, queue_size: int = _DEFAULT_QUEUE_SIZE) -> None:
        self._clock = clock
        self._queue_size = queue_size
        self._subscribers: dict[str, _Subscriber] = {}
        self._counter = 0
        self._closed = False

    @property
    def closed(self) -> bool:
        """``True`` once ``close()`` has run. Never flips back -- a closed hub is
        gone for the rest of the process's life, matching v1's ``_is_shutdown``
        (sse_manager.py:48, checked by ``is_shutdown()``)."""
        return self._closed

    def subscriber_count(self) -> int:
        """Number of currently-registered subscribers (v1's
        ``get_connection_count``, sse_manager.py:99-101)."""
        return len(self._subscribers)

    def subscribe(self, environment: str | None = None) -> tuple[str, asyncio.Queue[dict[str, Any] | None]]:
        """Register a new subscriber and return ``(subscriber_id, queue)``.
        ``environment`` is the authenticated key's scope (``None`` = unscoped,
        ``"all"`` behaves as unscoped -- module docstring), threaded in by the
        Round 6 events router at connect time per DR-0010. A ``None`` item means
        the stream is over: the subscriber fell too far behind. The caller owns
        draining ``queue`` for the life of its connection and MUST call
        ``unsubscribe()`` when it's done. Mirrors v1's ``add_connection``
        (sse_manager.py:50-64)."""
        self._counter += 1
        subscriber_id = f"sub_{self._counter}"
        # No maxsize: `broadcast` holds the bound, so the last item always fits.
        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        if self._closed:
            queue.put_nowait(self._shutdown_envelope(0))  # nobody would end this stream otherwise
        else:
            self._subscribers[subscriber_id] = _Subscriber(queue, environment or ALL_ENVIRONMENTS)
        return subscriber_id, queue

    def unsubscribe(self, subscriber_id: str) -> None:
        """Remove a subscriber. Idempotent -- unsubscribing an unknown or
        already-removed id is a no-op (v1's ``remove_connection``,
        sse_manager.py:66-70, has the same idempotence via ``dict.pop`` with a
        membership check)."""
        self._subscribers.pop(subscriber_id, None)

    def broadcast(self, type: str, data: Mapping[str, Any], environment: str | None = None) -> None:  # noqa: A002 -- "type" is the wire field name
        """Publish ``{type, data: {...}, timestamp}`` (obligation 4) to every
        subscriber whose scope admits ``environment`` (module docstring; ``None`` =
        not known, so unscoped subscribers only). Non-blocking and never raises: a
        subscriber that is ``queue_size`` events behind is dropped, and its stream
        ends after what it has queued."""
        envelope = self.envelope(type, data)
        for subscriber_id, subscriber in list(self._subscribers.items()):
            if not environment_admits(subscriber.environment, environment):
                continue
            if subscriber.queue.qsize() < self._queue_size:
                subscriber.queue.put_nowait(envelope)
                continue
            _log.warning("event stream %s is %d events behind; ending it", subscriber_id, self._queue_size)
            self.unsubscribe(subscriber_id)
            subscriber.queue.put_nowait(None)

    def envelope(self, type: str, data: Mapping[str, Any]) -> dict[str, Any]:  # noqa: A002 -- "type" is the wire field name
        """Build an obligation-4 ``{type, data, timestamp}`` envelope on the injected
        ``Clock``. Public because the events router builds ONE envelope this hub does
        not publish -- the idle ``keepalive`` frame, which is per-connection and never
        broadcast (``api/routers/events.py``). Sharing this builder keeps a single
        source of truth for the envelope shape that
        ``test_envelope_shape_matches_obligation_4`` pins."""
        return {"type": type, "data": dict(data), "timestamp": self._clock.now().isoformat()}

    def _shutdown_envelope(self, grace_period: float) -> dict[str, Any]:
        return self.envelope(
            "server_shutdown",
            {"message": "Server is shutting down, please reconnect shortly", "grace_period": grace_period},
        )

    async def close(self, grace_period: float = 2.0) -> None:
        """Gracefully shut the hub down: queue a ``server_shutdown`` event to every
        subscriber, THEN flip ``closed``, THEN wait ``grace_period`` seconds before
        dropping every subscriber. Idempotent (a second ``close()`` is a no-op).

        This ordering is salvaged VERBATIM from ``SSEManager.shutdown()``
        (``reference-code/seedpod/seedpod/core/sse_manager.py:165-215``) -- see the
        module docstring's "shutdown dance" section for why the order (queue first,
        flag second) is load-bearing, not incidental.
        """
        if self._closed:
            return  # sse_manager.py:175-177 -- already shutdown, no-op

        if not self._subscribers:
            # sse_manager.py:179-183 -- nothing to drain, just flip the flag.
            self._closed = True
            return

        # Queue the shutdown event to every subscriber BEFORE flipping the closed
        # flag (sse_manager.py:188-201, comment preserved: "Queue shutdown event to
        # all connections BEFORE setting shutdown flag -- this ensures events are in
        # the queue when streams start draining"). To every subscriber, whatever its
        # scope and however far behind it is.
        envelope = self._shutdown_envelope(grace_period)
        for subscriber in self._subscribers.values():
            subscriber.queue.put_nowait(envelope)

        # NOW set the closed flag (sse_manager.py:203-205: "NOW set shutdown flag so
        # streams will start draining").
        self._closed = True

        # Wait for the grace period so clients can actually receive the message
        # before their subscriber is dropped (sse_manager.py:207-209).
        await asyncio.sleep(grace_period)

        # Close all subscribers (sse_manager.py:211-215).
        self._subscribers.clear()
