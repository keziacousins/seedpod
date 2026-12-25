"""``MetricsCollector``: what each active instance and cluster uses, kept in memory for an hour (DR-0063).

One timed loop. Each pass reads every ``active`` instance (``ReadInstanceStats``, ssh-k3s plane) and every
``active`` cluster (``ReadNodeStats``, kubectl plane), a few at a time, and appends one point to each series.

**What it never does.** It writes nothing to the database and calls no ``Dispatcher``. A read that fails, times
out or comes back unusable is a "no data" point: it changes no state and never triggers a transition,
compensation or retry (the next pass is the retry). A failure is never shown as an absence: the series gets a
point whose figures are ``None``, and an entity that was not read at all has no fresh point, which reads the
same. The DR-0008 order holds: one short transaction lists the rows, it closes, and then the IO runs with no
transaction open.

**CPU of an instance (DR-0063 point 3, the choice).** A CPU percentage needs two ``/proc/stat`` samples.
There were two ways to get them: two reads inside the one ssh command, a second apart, or the sample of the
previous pass. This collector uses **two reads in one command**. Reasons: the figure is there on the first
pass and after every gap, with no state kept between passes to go wrong (a reboot, a failed pass, a restart of
seedpod); the provider stays stateless (DESIGN.md decision 5); and the parser can be tested on one input. The
cost is one second more on each connection, and a one-second window, which is noisier than 15 s: the chart
shows peaks a mean over the interval would smooth out. The pass runs the reads in parallel, so the second
does not add up over instances.

**Timing.** The loop reads, then sleeps ``interval`` seconds. Two passes never overlap, and a slow pass (a
host that times out) makes the next one later, not a second one concurrent. Each read has its own timeout. Every
point carries the time the pass started.

**Memory.** At most ``window`` seconds per series, and at most ``max_series`` series. Pod and container series, whose
number a cluster chooses, are capped on their own: half of ``max_series`` in all and a quarter for each cluster,
and a full cluster drops the series that has gone longest without a point (a pod that is gone) to make room for a
new name. A pod or container that is current is never dropped for another, so a new name that finds no stale series
is not recorded. The series of instances, clusters and nodes are never evicted and never starved. A series of something
that is no longer there (an instance that left ``active``, a pod that was deleted) is dropped, at once for an
instance or a cluster, and when its last point leaves the window for a pod.

**Not behind ``background_tasks`` here.** ``App.start()`` starts it only when ``background_tasks`` is on and the
interval is above 0. A test that wants a pass calls ``tick()``.
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import logging
from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from seedpod.core.clock import Clock
from seedpod.core.errors import ProviderError
from seedpod.core.instance_template import InstanceTemplate
from seedpod.core.metrics import (
    MachineFigures,
    NodeStats,
    WorkloadFigures,
    aggregate_nodes,
    allocatable_total,
    is_node_name,
)
from seedpod.core.resources import ResourceAmounts
from seedpod.data.repositories import ClusterRow, InstanceRow, Repositories
from seedpod.data.uow import UnitOfWork
from seedpod.engine.steps.cluster import SshIdentity
from seedpod.providers.contract import Provider, ReadInstanceStats, ReadNodeStats, Result, SSHTarget
from seedpod.services.crypto import CryptoService

__all__ = ["MetricsCollector", "Point", "machine_columns", "workload_columns"]

_log = logging.getLogger(__name__)

_WORKLOAD = frozenset({"pod", "container"})
Key = tuple[str, ...]  # ("instance", id) | ("cluster", id) | ("node", id, node) | ("pod", id, ns, pod) | ("container", id, ns, pod, container)

WINDOW_SECONDS = 3600
_MAX_SERIES = 4000  # six instances and a few clusters need a few hundred
_CONCURRENCY = 8
_SSH_CONNECT_TIMEOUT_S = 5
_SSH_COMMAND_TIMEOUT_S = 10  # the script sleeps 1 s
_INSTANCE_READ_TIMEOUT_S = 20.0  # the ssh limits above, with room; the outer limit also covers a hung provider
_CLUSTER_READ_TIMEOUT_S = 40.0


@dataclass(frozen=True)
class Point:
    """One reading at one time. ``figures`` is ``None`` for "no data"."""

    t: float  # seconds since the epoch: the time the pass started
    figures: MachineFigures | WorkloadFigures | None


def machine_columns(points: list[Point]) -> dict[str, list[float | int | None]]:
    """The series of an instance, a node or a cluster, as parallel lists: one value per point, ``None`` for no
    data. ``t`` is the time of each point."""
    columns: dict[str, list[float | int | None]] = {
        name: [] for name in ("t", "cpu_percent", "memory_percent", "swap_percent", "pressure_percent", "load1", "disk_percent")
    }
    for point in points:
        f = point.figures if isinstance(point.figures, MachineFigures) else None
        columns["t"].append(round(point.t, 3))
        for name in columns:
            if name != "t":
                columns[name].append(getattr(f, name, None) if f is not None else None)
    return columns


def workload_columns(points: list[Point]) -> dict[str, list[float | int | None]]:
    """The series of a pod or a container."""
    columns: dict[str, list[float | int | None]] = {n: [] for n in ("t", "cpu_millicores", "memory_bytes", "swap_bytes")}
    for point in points:
        f = point.figures if isinstance(point.figures, WorkloadFigures) else None
        columns["t"].append(round(point.t, 3))
        for name in columns:
            if name != "t":
                columns[name].append(getattr(f, name) if f is not None else None)
    return columns


class MetricsCollector:
    """``MetricsCollector(uow, repos, ssh, kubectl, crypto, templates, ssh_identities, clock, interval=15.0)``.

    ``ssh`` and ``kubectl`` are the ssh-k3s and kubectl providers (any ``Provider``-shaped double in a test).
    ``templates`` is the live mapping the app holds, read at each pass. ``interval`` 0 turns the loop off."""

    def __init__(
        self,
        uow: UnitOfWork,
        repos: Repositories,
        ssh: Provider,
        kubectl: Provider,
        crypto: CryptoService,
        templates: Callable[[], Mapping[str, InstanceTemplate]] | Mapping[str, InstanceTemplate],
        ssh_identities: Mapping[str, SshIdentity],
        clock: Clock,
        interval: float = 15.0,
        *,
        window_seconds: int = WINDOW_SECONDS,
        concurrency: int = _CONCURRENCY,
        instance_timeout: float = _INSTANCE_READ_TIMEOUT_S,
        cluster_timeout: float = _CLUSTER_READ_TIMEOUT_S,
        max_series: int = _MAX_SERIES,
        max_workload_series: int | None = None,
        max_workload_series_per_cluster: int | None = None,
    ) -> None:
        self._uow, self._repos, self._ssh, self._kubectl, self._crypto = uow, repos, ssh, kubectl, crypto
        self._templates = templates if callable(templates) else (lambda: templates)
        self._ssh_identities, self._clock = ssh_identities, clock
        self.interval = interval
        self.window_seconds = window_seconds
        self._concurrency = max(1, concurrency)
        self._instance_timeout, self._cluster_timeout = instance_timeout, cluster_timeout
        self._max_series = max_series
        # Pods and containers are the only series a cluster chooses the number of (names come from the cluster, and
        # Jobs make new ones all day). They get half of `max_series` in all and a quarter each cluster, so that
        # the series of instances, clusters and nodes (a few for each thing seedpod made) always have room.
        self._max_workload = max_series // 2 if max_workload_series is None else max_workload_series
        self._max_workload_per_cluster = (
            max_series // 4 if max_workload_series_per_cluster is None else max_workload_series_per_cluster
        )
        self._workload_count: dict[str, int] = {}
        self._workload_total = 0
        # Ticks are at least `interval` apart, so a window holds at most this many points of one series.
        self._max_points = int(window_seconds / interval) + 2 if interval > 0 else 2
        self._series: dict[Key, deque[Point]] = {}
        self._failing: dict[Key, str] = {}
        self._allocatable: dict[str, ResourceAmounts | None] = {}  # by cluster id (DR-0076)
        self._cap_logged = False
        self._task: asyncio.Task[None] | None = None
        self._last_pass: float | None = None

    # -- lifecycle ----------------------------------------------------------------------------------

    @property
    def enabled(self) -> bool:
        return self.interval > 0

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    def last_pass_at(self) -> float | None:
        """When the last pass started, in seconds since the epoch."""
        return self._last_pass

    async def start(self) -> None:
        """Idempotent. A no-op when the interval is 0. The first pass runs in the task, not before this returns:
        a host that does not answer must not delay the start of seedpod."""
        if self._task is None and self.enabled:
            self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        """Idempotent. Cancels a pass in progress: its ssh and kubectl children are killed by the transport."""
        task, self._task = self._task, None
        if task is None:
            return
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task

    async def _run(self) -> None:
        while True:
            try:
                await self.tick()
            except Exception:
                _log.exception("metrics pass failed, will retry on the next pass")
            await asyncio.sleep(self.interval)

    # -- one pass -----------------------------------------------------------------------------------

    async def tick(self) -> None:
        """One pass. The rows are read in one short transaction that closes before any IO (DR-0008)."""
        async with self._uow() as tx:
            instances = [r for r in self._repos.instances.list_all(tx) if r.status == "active"]
            clusters = self._repos.clusters.list_by_status(tx, ("active",))
        started = self._clock.now().timestamp()
        self._last_pass = started
        self._cap_logged = False
        self._drop_gone({r.id for r in instances}, {r.id for r in clusters})
        semaphore = asyncio.Semaphore(self._concurrency)
        reads = [self._read_instance(semaphore, row, started) for row in instances]
        reads += [self._read_cluster(semaphore, row, started) for row in clusters]
        await asyncio.gather(*reads)  # each read isolates its own failure
        self._expire(started)

    async def _read_instance(self, semaphore: asyncio.Semaphore, row: InstanceRow, started: float) -> None:
        key: Key = ("instance", row.id)
        figures: MachineFigures | None = None
        try:
            command = self._instance_command(row)
            if command is None:
                self._note(key, "no ssh address, key, user or host key")
            else:
                async with semaphore:
                    value = await self._call(self._ssh, command, self._instance_timeout)
                figures = value if isinstance(value, MachineFigures) else None
                self._note(key, None if figures is not None else "the answer was not usable")
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 -- one instance's failure is its own "no data"
            self._note(key, _reason(exc), exc)
        self._record(key, started, figures)

    async def _read_cluster(self, semaphore: asyncio.Semaphore, row: ClusterRow, started: float) -> None:
        key: Key = ("cluster", row.id)
        nodes: tuple[NodeStats, ...] | None = None
        try:
            if not row.encrypted_kubeconfig or not row.kubeconfig_key_class:
                self._note(key, "no kubeconfig")
            else:
                kubeconfig = self._crypto.decrypt(row.encrypted_kubeconfig, row.kubeconfig_key_class)
                async with semaphore:
                    value = await self._call(self._kubectl, ReadNodeStats(kubeconfig=kubeconfig), self._cluster_timeout)
                nodes = value if isinstance(value, tuple) else None
                self._note(key, None if nodes is not None else "the answer was not usable")
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            self._note(key, _reason(exc), exc)
        if nodes is None:
            self._record(key, started, None)  # the cluster did not answer: no data for it and for each node
            for node_key in [k for k in self._series if k[0] == "node" and k[1] == row.id]:
                self._record(node_key, started, None)
            return
        self._record(key, started, aggregate_nodes(nodes))
        self._allocatable[row.id] = allocatable_total(nodes)
        for node in nodes:
            if not is_node_name(node.name):
                continue
            self._record(("node", row.id, node.name), started, node.summary.node if node.summary else None)
            if node.summary is None:
                continue
            for pod in node.summary.pods:
                if not self._record(("pod", row.id, pod.namespace, pod.name), started, pod.figures):
                    continue  # no room for the pod: none for its containers either
                for container in pod.containers:
                    self._record(("container", row.id, pod.namespace, pod.name, container.name), started, container.figures)

    def _instance_command(self, row: InstanceRow) -> ReadInstanceStats | None:
        """The read, or ``None`` when something it needs is missing. Where the key, the user and the host come
        from is what ``instance.load_spec`` and ``instance.boot`` use: the provider's SSH identity file, the
        template's ``ssh_user``, the row's address and the host keys pinned at provision (DR-0055)."""
        template = self._templates().get(row.template)
        identity = self._ssh_identities.get(row.provider)
        if template is None or identity is None or identity.private_key_path is None or not row.known_hosts:
            return None
        if row.address is None or not _is_host(row.address):
            return None
        return ReadInstanceStats(
            ssh=SSHTarget(
                host=row.address, user=template.ssh_user, private_key_path=identity.private_key_path,
                connection_timeout_s=_SSH_CONNECT_TIMEOUT_S, command_timeout_s=_SSH_COMMAND_TIMEOUT_S,
            ),
            known_hosts=row.known_hosts,
        )

    @staticmethod
    async def _call(provider: Provider, command: Any, timeout: float) -> Any:
        """Run one command to its ``Result`` value, within ``timeout``. A raised ``ProviderError`` or a
        timeout propagates to the caller, which turns it into "no data"."""
        async with asyncio.timeout(timeout):
            value = None
            async for event in provider.execute(command):
                if isinstance(event, Result):
                    value = event.value
            return value

    # -- the store ----------------------------------------------------------------------------------

    def _record(self, key: Key, t: float, figures: MachineFigures | WorkloadFigures | None) -> bool:
        """Append one point. ``False`` when the series is new and there is no room for it."""
        if figures is not None and not figures.has_data():
            figures = None
        series = self._series.get(key)
        if series is None:
            workload = key[0] in _WORKLOAD
            if workload and not self._make_room_for_workload(key[1], t):
                return False
            if len(self._series) >= self._max_series:  # the machine series: never evicted, and never near this
                self._warn_full()
                return False
            series = self._series[key] = deque(maxlen=self._max_points)
            if workload:
                self._workload_count[key[1]] = self._workload_count.get(key[1], 0) + 1
                self._workload_total += 1
        series.append(Point(t, figures))
        return True

    def _make_room_for_workload(self, cluster_id: str, t: float) -> bool:
        """Room for one more pod or container series of this cluster. When the cluster is at its share, or all
        clusters are at theirs, the series that has gone longest without a point is dropped, and only a series
        that this pass has not written (a pod that is gone), so a pass never drops what it just recorded.
        ``False`` when every series is current: the new name is not recorded, and it is logged once a pass."""
        while (
            self._workload_count.get(cluster_id, 0) >= self._max_workload_per_cluster
            or self._workload_total >= self._max_workload
        ):
            per_cluster = self._workload_count.get(cluster_id, 0) >= self._max_workload_per_cluster
            stale = [
                (series[-1].t, key) for key, series in self._series.items()
                if key[0] in _WORKLOAD and series and series[-1].t < t and (not per_cluster or key[1] == cluster_id)
            ]
            if not stale:
                self._warn_full()
                return False
            self._delete_workload(min(stale)[1])
        return True

    def _delete_workload(self, key: Key) -> None:
        """Drop a pod series with its containers, or a container series."""
        doomed = [key]
        if key[0] == "pod":
            doomed += [k for k in self._series if k[0] == "container" and k[1:4] == key[1:4]]
        for k in doomed:
            self._delete(k)

    def _delete(self, key: Key) -> None:
        if self._series.pop(key, None) is None:
            return
        if key[0] in _WORKLOAD:
            self._workload_total -= 1
            left = self._workload_count.get(key[1], 1) - 1
            if left > 0:
                self._workload_count[key[1]] = left
            else:
                self._workload_count.pop(key[1], None)

    def _warn_full(self) -> None:
        if not self._cap_logged:  # once a pass: a cluster can offer thousands of new names
            self._cap_logged = True
            _log.warning("metrics: %d series held, new ones are not recorded", len(self._series))

    def _note(self, key: Key, reason: str | None, exc: BaseException | None = None) -> None:
        """Log a change, not every pass: once when an entity stops answering, once when it answers again."""
        failing = key in self._failing
        if reason is not None and not failing:
            self._failing[key] = reason
            _log.warning("metrics: %s %s: no data (%s)", key[0], key[1], reason)
        elif reason is None and failing:
            del self._failing[key]
            _log.info("metrics: %s %s answers again", key[0], key[1])
        elif reason is not None and exc is not None:
            _log.debug("metrics: %s %s: still no data (%s)", key[0], key[1], reason)

    def _drop_gone(self, instance_ids: set[str], cluster_ids: set[str]) -> None:
        """An instance or a cluster that is not ``active`` is not read, and its figures are not shown."""
        for key in list(self._series):
            live = key[1] in (instance_ids if key[0] == "instance" else cluster_ids)
            if not live:
                self._delete(key)
        for key in list(self._failing):
            if key not in self._series:
                del self._failing[key]
        for cluster_id in self._allocatable.keys() - cluster_ids:
            del self._allocatable[cluster_id]

    def _expire(self, now: float) -> None:
        """Drop points older than the window, and a series with none left (a deleted pod)."""
        horizon = now - self.window_seconds
        for key in list(self._series):
            series = self._series[key]
            while series and series[0].t < horizon:
                series.popleft()
            if not series:
                self._delete(key)
        # A pod or container that this pass did not see keeps its old points until they age out, and reads as
        # "no data" in the meantime (`current`), because its newest point is not fresh.

    # -- reads, for the API -------------------------------------------------------------------------

    def points(self, key: Key) -> list[Point]:
        return list(self._series.get(key, ()))

    def current(self, key: Key, now: float) -> tuple[MachineFigures | WorkloadFigures | None, float | None]:
        """The newest figures of a series, and when they were taken. ``(None, t)`` when the newest point is "no
        data", and ``(None, t)`` too when it is older than two passes and a read timeout, because a series that
        has stopped getting points is not a current reading. ``(None, None)`` for a series never recorded."""
        series = self._series.get(key)
        if not series:
            return None, None
        last = series[-1]
        if now - last.t > 2 * self.interval + self._cluster_timeout:
            return None, last.t
        return last.figures, last.t

    def allocatable(self, cluster_id: str) -> ResourceAmounts | None:
        """What the cluster's nodes can give to pods, from the last node list that was read. A pass that fails
        leaves it as it was: it says what the nodes are, not what they do now."""
        return self._allocatable.get(cluster_id)

    def node_names(self, cluster_id: str) -> list[str]:
        return sorted(k[2] for k in self._series if k[0] == "node" and k[1] == cluster_id)

    def pod_keys(self, cluster_id: str) -> list[tuple[str, str]]:
        return sorted((k[2], k[3]) for k in self._series if k[0] == "pod" and k[1] == cluster_id)

    def container_names(self, cluster_id: str, namespace: str, pod: str) -> list[str]:
        return sorted(k[4] for k in self._series if k[0] == "container" and k[1:4] == (cluster_id, namespace, pod))


def _is_host(address: str) -> bool:
    """An IP address, or a DNS name. Never something that ssh could read as an option or as ``user@host``, and
    never an address with a scope id (``fe80::1%eth0``): a ``%`` is refused whatever follows it."""
    if "%" in address:
        return False
    try:
        ipaddress.ip_address(address)
        return True
    except ValueError:
        return is_node_name(address)


def _reason(exc: BaseException) -> str:
    if isinstance(exc, TimeoutError):
        return "the read timed out"
    if isinstance(exc, ProviderError):
        return f"{type(exc).__name__} ({exc.code})"
    return f"{type(exc).__name__}"
