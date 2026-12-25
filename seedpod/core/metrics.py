"""Pure parsers for what an instance and a kubelet report about their load (DR-0063 decision 5).

The input is untrusted. An agent on an instance has root through sudo, so the VM can print any figures. A
kubelet answers for a cluster a project owns. So each parser takes numbers only, in fixed fields, under a size
cap and inside bounds. Anything else is "no data": a field that is out of bounds is ``None``, and an answer
with no usable field is ``None`` as a whole. A parser never raises on its input and never guesses.

False figures can mislead the view. They cannot change seedpod's state: nothing acts on them.

Two inputs:

- ``INSTANCE_STATS_SCRIPT`` is the one fixed command run on an instance. It takes no input from any source.
  ``parse_instance_stats`` reads what it prints. CPU load needs two ``/proc/stat`` samples, so the script reads
  the file twice, one second apart (DR-0063, point 3: the choice is explained in ``seedpod/runtime/metrics.py``).
- ``parse_node_capacities`` and ``parse_node_summary`` read ``kubectl get nodes -o json`` and the kubelet's
  summary API for one node (``/api/v1/nodes/<node>/proxy/stats/summary``).

Names that come back (node, namespace, pod, container) are checked against the Kubernetes name rules, so that
no name can reach a URL path, a log line or the UI with a character that is not allowed there.

No IO, no clock. Nothing here imports a library that does either.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from seedpod.core.resources import ResourceAmounts, read_amounts

__all__ = [
    "INSTANCE_STATS_SCRIPT",
    "MAX_CONTAINERS_PER_POD",
    "MAX_INSTANCE_OUTPUT_BYTES",
    "MAX_NODES",
    "MAX_NODE_LIST_BYTES",
    "MAX_PODS_PER_NODE",
    "MAX_SUMMARY_BYTES",
    "ContainerStats",
    "MachineFigures",
    "NodeCapacity",
    "NodeStats",
    "NodeSummary",
    "PodStats",
    "WorkloadFigures",
    "aggregate_nodes",
    "allocatable_total",
    "is_node_name",
    "is_dns_subdomain",
    "parse_instance_stats",
    "parse_node_capacities",
    "parse_node_summary",
]

# ---------------------------------------------------------------------------
# Caps and bounds
# ---------------------------------------------------------------------------

MAX_INSTANCE_OUTPUT_BYTES = 8 * 1024  # a real answer is under 1 KiB
MAX_NODE_LIST_BYTES = 1024 * 1024
MAX_SUMMARY_BYTES = 4 * 1024 * 1024  # a node with 100 pods answers with a few hundred KiB
MAX_NODES = 64  # a seedpod cluster has a handful. More than this is read as no data, never cut short
MAX_PODS_PER_NODE = 512  # kubelet's default limit is 110
MAX_CONTAINERS_PER_POD = 64

_MAX_COUNTER = 10**15  # a /proc/stat field, in 1/100 s: 300 000 years of one CPU
_MAX_BYTES = 2**50  # 1 PiB
_MAX_NANOCORES = 10**15  # one million cores
_MAX_LOAD = 100_000.0
_MAX_CPUS = 100_000


# ---------------------------------------------------------------------------
# What the parsers return
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class MachineFigures:
    """One reading of a machine: an instance, or a node of a cluster. Every field may be ``None``: "no data".
    Percentages are 0 to 100. Bytes are whole numbers.

    ``swap_total_bytes == 0`` is a real answer ("the machine has no swap"), not "no data"."""

    cpu_percent: float | None = None
    load1: float | None = None  # instances only
    memory_used_bytes: int | None = None
    memory_total_bytes: int | None = None
    swap_used_bytes: int | None = None
    swap_total_bytes: int | None = None
    pressure_percent: float | None = None  # memory pressure: PSI "some", mean of the last 10 s
    disk_used_bytes: int | None = None  # instances only: the root file system
    disk_total_bytes: int | None = None

    @property
    def memory_percent(self) -> float | None:
        return _percent(self.memory_used_bytes, self.memory_total_bytes)

    @property
    def swap_percent(self) -> float | None:
        return _percent(self.swap_used_bytes, self.swap_total_bytes)

    @property
    def disk_percent(self) -> float | None:
        return _percent(self.disk_used_bytes, self.disk_total_bytes)

    def has_data(self) -> bool:
        return any(value is not None for value in self.__dict__.values())


@dataclass(frozen=True)
class WorkloadFigures:
    """One reading of a pod or a container. ``cpu_millicores`` is 1000 for one busy core."""

    cpu_millicores: float | None = None
    memory_bytes: int | None = None  # the working set
    swap_bytes: int | None = None

    def has_data(self) -> bool:
        return any(value is not None for value in self.__dict__.values())


@dataclass(frozen=True)
class ContainerStats:
    name: str
    figures: WorkloadFigures


@dataclass(frozen=True)
class PodStats:
    namespace: str
    name: str
    figures: WorkloadFigures
    containers: tuple[ContainerStats, ...] = ()


@dataclass(frozen=True)
class NodeCapacity:
    """What ``kubectl get nodes`` says a node has. A figure the node does not state is ``None``."""

    name: str
    cpu_cores: float | None
    memory_bytes: int | None
    allocatable: ResourceAmounts | None = None  # what is left for pods (DR-0076)


@dataclass(frozen=True)
class NodeSummary:
    node: MachineFigures
    pods: tuple[PodStats, ...] = ()


@dataclass(frozen=True)
class NodeStats:
    """One node of a cluster, as ``ReadNodeStats`` returns it. ``summary`` is ``None`` for "no data": the
    node did not answer, or its answer was not usable. ``cpu_cores`` is what the node has (``None`` when it
    does not say), which is what a cluster-wide CPU figure is weighted by."""

    name: str
    summary: NodeSummary | None
    cpu_cores: float | None = None
    allocatable: ResourceAmounts | None = None


# ---------------------------------------------------------------------------
# Small checks
# ---------------------------------------------------------------------------

_DNS_LABEL = re.compile(r"[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?")
_DNS_SUBDOMAIN = re.compile(r"[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?")


def is_dns_subdomain(value: object) -> bool:
    """Lowercase letters, digits, ``-`` and ``.``, at most 253 characters, with a letter or digit at each end: what
    Kubernetes takes as the name of a node or a pod. So no option of a command line, and no part of a path."""
    return isinstance(value, str) and len(value) <= 253 and _DNS_SUBDOMAIN.fullmatch(value) is not None and ".." not in value


def is_node_name(value: object) -> bool:
    """That keeps ``/``, ``..``, ``?``, ``#``, ``%`` and spaces out of the URL path
    ``/api/v1/nodes/<node>/proxy/stats/summary``."""
    return is_dns_subdomain(value)


def _is_label(value: object) -> bool:
    return isinstance(value, str) and _DNS_LABEL.fullmatch(value) is not None


def _percent(used: int | None, total: int | None) -> float | None:
    if used is None or total is None or total <= 0 or used < 0 or used > total:
        return None
    return round(used * 100.0 / total, 2)


def _number(value: object, *, low: float, high: float) -> float | None:
    """A JSON number inside ``[low, high]``. A bool, a string, NaN and infinity are not numbers here."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return float(value) if low <= value <= high else None


def _whole(value: object, *, high: int = _MAX_BYTES) -> int | None:
    """A JSON number that is a whole number from 0 to ``high``."""
    number = _number(value, low=0, high=high)
    if number is None or number != int(number):
        return None
    return int(number)


def _reject_constant(name: str) -> Any:
    raise ValueError(f"{name} is not a JSON number here")  # NaN, Infinity and -Infinity


def _load_json(raw: bytes, *, limit: int) -> Any | None:
    """The JSON in ``raw``, or ``None`` when it is over ``limit`` bytes, not UTF-8, not JSON, or nested so
    deep that the parser gives up."""
    if not isinstance(raw, bytes | bytearray) or len(raw) > limit:
        return None
    try:
        return json.loads(bytes(raw).decode("utf-8"), parse_constant=_reject_constant)
    except (ValueError, RecursionError):  # UnicodeDecodeError and JSONDecodeError are ValueErrors
        return None


# ---------------------------------------------------------------------------
# An instance
# ---------------------------------------------------------------------------

_S_LOAD, _S_STAT1, _S_STAT2, _S_MEM, _S_PRESSURE, _S_DISK = "loadavg", "stat1", "stat2", "meminfo", "pressure", "disk"

# The whole command. One line, no input, no quote of any outside text. `LC_ALL=C` fixes the number format.
# Every read may fail on its own (an old kernel has no pressure file): its section is then empty, and the
# command still exits 0, so the figures that did arrive are used.
INSTANCE_STATS_SCRIPT = (
    "export LC_ALL=C; "
    f"echo '#{_S_LOAD}'; cat /proc/loadavg 2>/dev/null; "
    f"echo '#{_S_STAT1}'; head -n 1 /proc/stat 2>/dev/null; "
    "sleep 1; "
    f"echo '#{_S_STAT2}'; head -n 1 /proc/stat 2>/dev/null; "
    f"echo '#{_S_MEM}'; grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo 2>/dev/null; "
    f"echo '#{_S_PRESSURE}'; cat /proc/pressure/memory 2>/dev/null; "
    f"echo '#{_S_DISK}'; df -P -k / 2>/dev/null | tail -n 1; "
    "true"
)

_SECTIONS = frozenset({_S_LOAD, _S_STAT1, _S_STAT2, _S_MEM, _S_PRESSURE, _S_DISK})
_NUM = r"(\d{1,18})"
_RE_LOAD = re.compile(r"(\d{1,6}\.\d{1,2}) \d{1,6}\.\d{1,2} \d{1,6}\.\d{1,2} ")
_RE_STAT = re.compile(r"cpu\s+(\d{1,18}(?:\s+\d{1,18}){3,9})\s*")
_RE_MEM = re.compile(r"(MemTotal|MemAvailable|SwapTotal|SwapFree):\s+" + _NUM + r" kB")
_RE_PRESSURE = re.compile(r"some avg10=(\d{1,3}\.\d{1,2}) avg60=\d{1,3}\.\d{1,2} avg300=\d{1,3}\.\d{1,2} total=\d{1,20}")
_RE_DISK = re.compile(r"\S{1,256}\s+" + _NUM + r"\s+" + _NUM + r"\s+" + _NUM + r"\s+\d{1,3}%\s+/")


def parse_instance_stats(raw: bytes) -> MachineFigures | None:
    """Read the output of ``INSTANCE_STATS_SCRIPT``. ``None`` when it is over the cap, not UTF-8 text, or has no
    usable figure at all. A section that is missing or wrong leaves its own fields ``None``. If a section
    appears twice, the first one is used: the second can only be the VM talking."""
    if not isinstance(raw, bytes | bytearray) or len(raw) > MAX_INSTANCE_OUTPUT_BYTES:
        return None
    try:
        text = bytes(raw).decode("utf-8")
    except UnicodeDecodeError:
        return None
    sections = _split_sections(text)
    mem_used, mem_total, swap_used, swap_total = _parse_meminfo(sections.get(_S_MEM, ()))
    disk_used, disk_total = _parse_disk(sections.get(_S_DISK, ()))
    figures = MachineFigures(
        cpu_percent=_cpu_percent(sections.get(_S_STAT1, ()), sections.get(_S_STAT2, ())),
        load1=_parse_load(sections.get(_S_LOAD, ())),
        memory_used_bytes=mem_used,
        memory_total_bytes=mem_total,
        swap_used_bytes=swap_used,
        swap_total_bytes=swap_total,
        pressure_percent=_parse_pressure(sections.get(_S_PRESSURE, ())),
        disk_used_bytes=disk_used,
        disk_total_bytes=disk_total,
    )
    return figures if figures.has_data() else None


def _split_sections(text: str) -> dict[str, tuple[str, ...]]:
    sections: dict[str, list[str]] = {}
    current: list[str] | None = None
    for line in text.splitlines():
        name = line[1:] if line.startswith("#") else None
        if name in _SECTIONS:
            current = None if name in sections else sections.setdefault(name, [])
        elif current is not None:
            current.append(line)
    return {name: tuple(lines) for name, lines in sections.items()}


def _parse_load(lines: tuple[str, ...]) -> float | None:
    if len(lines) != 1 or (m := _RE_LOAD.match(lines[0])) is None:
        return None
    return _number(float(m.group(1)), low=0.0, high=_MAX_LOAD)


def _stat_counters(lines: tuple[str, ...]) -> tuple[int, int] | None:
    """``(busy, total)`` in 1/100 s from the ``cpu`` line, or ``None``. Fields: user, nice, system, idle, iowait,
    irq, softirq, steal. ``guest`` and ``guest_nice`` are already inside user and nice."""
    if len(lines) != 1 or (m := _RE_STAT.fullmatch(lines[0])) is None:
        return None
    fields = [int(field) for field in m.group(1).split()][:8]
    if any(field > _MAX_COUNTER for field in fields):
        return None
    idle = fields[3] + (fields[4] if len(fields) > 4 else 0)
    total = sum(fields)
    return total - idle, total


def _cpu_percent(first: tuple[str, ...], second: tuple[str, ...]) -> float | None:
    a, b = _stat_counters(first), _stat_counters(second)
    if a is None or b is None:
        return None
    busy, total = b[0] - a[0], b[1] - a[1]
    if total <= 0 or busy < 0 or busy > total:  # a reboot, a wrapped counter or a false answer
        return None
    return round(busy * 100.0 / total, 2)


def _parse_meminfo(lines: tuple[str, ...]) -> tuple[int | None, int | None, int | None, int | None]:
    values: dict[str, int] = {}
    for line in lines:
        m = _RE_MEM.fullmatch(line.rstrip())
        if m is not None and m.group(1) not in values:
            values[m.group(1)] = int(m.group(2)) * 1024
    total, available = values.get("MemTotal"), values.get("MemAvailable")
    mem_total = total if total is not None and 0 < total <= _MAX_BYTES else None
    mem_used = total - available if mem_total is not None and available is not None and 0 <= available <= total else None
    swap_total_raw, swap_free = values.get("SwapTotal"), values.get("SwapFree")
    swap_total = swap_total_raw if swap_total_raw is not None and 0 <= swap_total_raw <= _MAX_BYTES else None
    swap_used = (
        swap_total - swap_free if swap_total is not None and swap_free is not None and 0 <= swap_free <= swap_total else None
    )
    return mem_used, mem_total if mem_used is not None else None, swap_used, swap_total if swap_used is not None else None


def _parse_pressure(lines: tuple[str, ...]) -> float | None:
    for line in lines:
        m = _RE_PRESSURE.fullmatch(line.rstrip())
        if m is not None:
            return _number(float(m.group(1)), low=0.0, high=100.0)
    return None


def _parse_disk(lines: tuple[str, ...]) -> tuple[int | None, int | None]:
    if len(lines) != 1 or (m := _RE_DISK.fullmatch(lines[0].rstrip())) is None:
        return None, None
    total, used = int(m.group(1)) * 1024, int(m.group(2)) * 1024
    if not 0 < total <= _MAX_BYTES or not 0 <= used <= total:
        return None, None
    return used, total


# ---------------------------------------------------------------------------
# A cluster
# ---------------------------------------------------------------------------

_RE_CPU_QUANTITY = re.compile(r"(\d{1,9})(m?)")
_RE_MEMORY_QUANTITY = re.compile(r"(\d{1,18})(Ki|Mi|Gi|Ti|k|K|M|G|T)?")
_MEMORY_UNITS = {
    None: 1, "Ki": 1024, "Mi": 1024**2, "Gi": 1024**3, "Ti": 1024**4,
    "k": 1000, "K": 1000, "M": 1000**2, "G": 1000**3, "T": 1000**4,
}


def _cpu_quantity(value: object) -> float | None:
    """``"4"`` or ``"3500m"`` as cores. Nothing else (no fraction, no exponent)."""
    if not isinstance(value, str) or (m := _RE_CPU_QUANTITY.fullmatch(value)) is None:
        return None
    cores = int(m.group(1)) / (1000 if m.group(2) else 1)
    return cores if 0 < cores <= _MAX_CPUS else None


def _memory_quantity(value: object) -> int | None:
    """``"16384Mi"``, ``"16Gi"``, ``"16G"`` or a plain number, as bytes. Nothing else."""
    if not isinstance(value, str) or (m := _RE_MEMORY_QUANTITY.fullmatch(value)) is None:
        return None
    size = int(m.group(1)) * _MEMORY_UNITS[m.group(2)]
    return size if 0 < size <= _MAX_BYTES else None


def parse_node_capacities(raw: bytes) -> tuple[NodeCapacity, ...] | None:
    """The nodes in ``kubectl get nodes -o json``, with what each has (``status.capacity``). ``None`` when the
    answer is over the cap or not a node list, or has more than ``MAX_NODES`` nodes: an answer that cannot be
    read in full is "no data", never a shorter list. A node with a name that is not a valid node name is left
    out, because its name cannot go into a URL."""
    doc = _load_json(raw, limit=MAX_NODE_LIST_BYTES)
    items = doc.get("items") if isinstance(doc, dict) else None
    if not isinstance(items, list) or len(items) > MAX_NODES:
        return None
    nodes: list[NodeCapacity] = []
    seen: set[str] = set()
    for item in items:
        metadata = item.get("metadata") if isinstance(item, dict) else None
        name = metadata.get("name") if isinstance(metadata, dict) else None
        if not is_node_name(name) or name in seen:
            continue
        status = item.get("status")
        capacity = status.get("capacity") if isinstance(status, dict) else None
        capacity = capacity if isinstance(capacity, dict) else {}
        seen.add(name)
        allocatable = status.get("allocatable") if isinstance(status, dict) else None
        nodes.append(NodeCapacity(
            name, _cpu_quantity(capacity.get("cpu")), _memory_quantity(capacity.get("memory")),
            read_amounts(allocatable) if allocatable is not None else None,
        ))
    return tuple(nodes)


def _workload(section: object) -> WorkloadFigures:
    """The figures of one pod or container, from its summary entry."""
    section = section if isinstance(section, dict) else {}
    cpu, memory, swap = (section.get(key) for key in ("cpu", "memory", "swap"))
    nano = _number(cpu.get("usageNanoCores"), low=0, high=_MAX_NANOCORES) if isinstance(cpu, dict) else None
    working_set = _whole(memory.get("workingSetBytes")) if isinstance(memory, dict) else None
    swap_used = _whole(swap.get("swapUsageBytes")) if isinstance(swap, dict) else None
    return WorkloadFigures(
        cpu_millicores=round(nano / 1_000_000, 3) if nano is not None else None,
        memory_bytes=working_set,
        swap_bytes=swap_used,
    )


def _node_figures(node: object, capacity: NodeCapacity | None) -> MachineFigures:
    node = node if isinstance(node, dict) else {}
    cpu, memory, swap = (node.get(key) for key in ("cpu", "memory", "swap"))
    nano = _number(cpu.get("usageNanoCores"), low=0, high=_MAX_NANOCORES) if isinstance(cpu, dict) else None
    cores = capacity.cpu_cores if capacity is not None else None
    cpu_percent = None
    if nano is not None and cores is not None:
        percent = nano / (cores * 1e9) * 100.0
        cpu_percent = round(percent, 2) if percent <= 100.0 else None  # more than every core is not a reading
    used = _whole(memory.get("workingSetBytes")) if isinstance(memory, dict) else None
    total = capacity.memory_bytes if capacity is not None else None
    if used is not None and total is not None and used > total:
        used = total = None  # the node cannot use more than it has
    swap_used = _whole(swap.get("swapUsageBytes")) if isinstance(swap, dict) else None
    swap_free = _whole(swap.get("swapAvailableBytes")) if isinstance(swap, dict) else None
    swap_total = swap_used + swap_free if swap_used is not None and swap_free is not None else None
    pressure = None
    psi = memory.get("psi") if isinstance(memory, dict) else None
    some = psi.get("some") if isinstance(psi, dict) else None
    if isinstance(some, dict):
        pressure = _number(some.get("avg10"), low=0.0, high=100.0)
    return MachineFigures(
        cpu_percent=cpu_percent,
        memory_used_bytes=used,
        memory_total_bytes=total if used is not None else None,
        swap_used_bytes=swap_used if swap_total is not None else None,
        swap_total_bytes=swap_total,
        pressure_percent=pressure,
    )


def parse_node_summary(raw: bytes, capacity: NodeCapacity | None = None) -> NodeSummary | None:
    """Read the kubelet's ``stats/summary`` for one node. ``capacity`` (from ``parse_node_capacities``) turns CPU
    and memory use into percentages. ``None`` when the answer is over the cap, not a summary, has more than
    ``MAX_PODS_PER_NODE`` pods, or holds no usable figure. A pod or container with an invalid name, or a pod
    with more than ``MAX_CONTAINERS_PER_POD`` containers, is left out. A name that appears twice keeps its
    first entry."""
    doc = _load_json(raw, limit=MAX_SUMMARY_BYTES)
    if not isinstance(doc, dict) or not isinstance(doc.get("node"), dict):
        return None
    pods_raw = doc.get("pods", [])
    if not isinstance(pods_raw, list) or len(pods_raw) > MAX_PODS_PER_NODE:
        return None
    pods: list[PodStats] = []
    seen: set[tuple[str, str]] = set()
    for entry in pods_raw:
        ref = entry.get("podRef") if isinstance(entry, dict) else None
        namespace = ref.get("namespace") if isinstance(ref, dict) else None
        name = ref.get("name") if isinstance(ref, dict) else None
        if not _is_label(namespace) or not is_node_name(name) or (namespace, name) in seen:
            continue
        containers_raw = entry.get("containers", [])
        if not isinstance(containers_raw, list) or len(containers_raw) > MAX_CONTAINERS_PER_POD:
            continue
        containers: list[ContainerStats] = []
        names: set[str] = set()
        for container in containers_raw:
            container_name = container.get("name") if isinstance(container, dict) else None
            if not _is_label(container_name) or container_name in names:
                continue
            names.add(container_name)
            containers.append(ContainerStats(container_name, _workload(container)))
        seen.add((namespace, name))
        pods.append(PodStats(namespace, name, _workload(entry), tuple(containers)))
    node = _node_figures(doc["node"], capacity)
    summary = NodeSummary(node=node, pods=tuple(pods))
    return summary if node.has_data() or any(pod.figures.has_data() for pod in pods) else None


def allocatable_total(nodes: Sequence[NodeStats]) -> ResourceAmounts | None:
    """What all nodes together can give to pods. ``None`` when a node does not say: a sum over only some of the
    nodes would pass for the whole cluster. A node that did not answer for its summary still counts."""
    amounts = [node.allocatable for node in nodes]
    if not amounts or any(a is None or a.cpu_millicores is None or a.memory_bytes is None for a in amounts):
        return None
    return ResourceAmounts(
        sum(a.cpu_millicores for a in amounts),  # type: ignore[union-attr, misc]
        sum(a.memory_bytes for a in amounts),  # type: ignore[union-attr, misc]
    )


def aggregate_nodes(nodes: Sequence[NodeStats]) -> MachineFigures | None:
    """One reading of a whole cluster, from the nodes that answered. ``None`` when none did.

    A sum or a mean over only some of the nodes would pass for the whole cluster, so each figure is given only
    when every node that answered has it: CPU is the mean of the nodes' percentages weighted by their cores,
    memory and swap are the sums of used over the sums of total. Pressure is the highest of any node, since one
    node under pressure is the news. A figure that some node lacks is ``None``."""
    answered = [(node.summary.node, node.cpu_cores) for node in nodes if node.summary is not None]
    if not answered:
        return None
    figures = [f for f, _ in answered]
    cores = [c for _, c in answered]
    cpu = None
    if all(f.cpu_percent is not None for f in figures) and all(c is not None and c > 0 for c in cores):
        total_cores = sum(cores)  # type: ignore[arg-type]
        cpu = round(sum(f.cpu_percent * c for f, c in zip(figures, cores, strict=True)) / total_cores, 2)  # type: ignore[operator]
    mem_used = mem_total = swap_used = swap_total = None
    if all(f.memory_used_bytes is not None and f.memory_total_bytes is not None for f in figures):
        mem_used = sum(f.memory_used_bytes for f in figures)  # type: ignore[misc]
        mem_total = sum(f.memory_total_bytes for f in figures)  # type: ignore[misc]
    if all(f.swap_used_bytes is not None and f.swap_total_bytes is not None for f in figures):
        swap_used = sum(f.swap_used_bytes for f in figures)  # type: ignore[misc]
        swap_total = sum(f.swap_total_bytes for f in figures)  # type: ignore[misc]
    pressures = [f.pressure_percent for f in figures if f.pressure_percent is not None]
    result = MachineFigures(
        cpu_percent=cpu,
        memory_used_bytes=mem_used,
        memory_total_bytes=mem_total,
        swap_used_bytes=swap_used,
        swap_total_bytes=swap_total,
        pressure_percent=max(pressures) if pressures else None,
    )
    return result if result.has_data() else None
