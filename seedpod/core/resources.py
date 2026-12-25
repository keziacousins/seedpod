"""What a pod asks for and may use, read from its spec (DR-0076).

Two answers must stay apart: "not set" (a figure is ``None``) and "cannot be read" (the whole
``ResourceAmounts`` is ``None``). A limit that cannot be read must never be shown as "no limit".

Kubernetes takes an amount of 0 as "not set", so 0 is ``None`` here too.

No IO, no clock.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import ROUND_CEILING, Decimal
from typing import Any

__all__ = ["ResourceAmounts", "container_resources", "parse_quantity", "pod_resources", "read_amounts"]

_QUANTITY = re.compile(r"\+?(\d{1,30}(?:\.\d{0,30})?|\.\d{1,30})(?:([numkMGTPE]|[KMGTPE]i)|[eE]([+-]?\d{1,2}))?")
_SUFFIXES = {
    "n": Decimal("1e-9"), "u": Decimal("1e-6"), "m": Decimal("1e-3"),
    "k": Decimal(10**3), "M": Decimal(10**6), "G": Decimal(10**9),
    "T": Decimal(10**12), "P": Decimal(10**15), "E": Decimal(10**18),
    "Ki": Decimal(2**10), "Mi": Decimal(2**20), "Gi": Decimal(2**30),
    "Ti": Decimal(2**40), "Pi": Decimal(2**50), "Ei": Decimal(2**60),
}
_MAX_MILLICORES = 100_000 * 1000
_MAX_BYTES = 2**50  # 1 PiB


@dataclass(frozen=True)
class ResourceAmounts:
    """An amount of CPU and of memory. ``None`` is "not set"."""

    cpu_millicores: int | None = None  # 1000 is one core
    memory_bytes: int | None = None

    def as_dict(self) -> dict[str, int | None]:
        return {"cpu_millicores": self.cpu_millicores, "memory_bytes": self.memory_bytes}


class _Unreadable(ValueError):
    """Stays inside this module: it becomes a ``None`` result."""


def parse_quantity(value: object) -> Decimal | None:
    """A Kubernetes quantity: ``"500m"``, ``"1.5"``, ``"512Mi"``, ``"128M"``, ``"1e3"``. ``None`` when it is not
    one, or is negative."""
    if isinstance(value, int) and not isinstance(value, bool):
        value = str(value)
    if not isinstance(value, str) or (m := _QUANTITY.fullmatch(value)) is None:
        return None
    number, suffix, exponent = m.groups()
    if suffix:
        return Decimal(number) * _SUFFIXES[suffix]
    return Decimal(number).scaleb(int(exponent or 0))


def _whole(value: object, *, scale: int, high: int) -> int | None:
    """The amount in whole units, rounded up as Kubernetes does. ``None`` when it is not set."""
    if value is None:
        return None
    amount = parse_quantity(value)
    if amount is None or amount * scale > high:
        raise _Unreadable
    return int((amount * scale).to_integral_value(ROUND_CEILING)) or None


def _amounts(section: object) -> ResourceAmounts:
    if section is None:
        return ResourceAmounts()
    if not isinstance(section, Mapping):
        raise _Unreadable
    return ResourceAmounts(
        _whole(section.get("cpu"), scale=1000, high=_MAX_MILLICORES),
        _whole(section.get("memory"), scale=1, high=_MAX_BYTES),
    )


def read_amounts(section: object) -> ResourceAmounts | None:
    """The CPU and memory of a map such as ``limits`` or a node's ``allocatable``. ``None`` when it cannot be read."""
    try:
        return _amounts(section)
    except _Unreadable:
        return None


def _mapping(value: object) -> Mapping[str, Any]:
    if value is None:
        return {}
    if not isinstance(value, Mapping):
        raise _Unreadable
    return value


def _containers(spec: Mapping[str, Any], key: str) -> list[Mapping[str, Any]]:
    """Every pod has at least one container, so a spec without any was not read."""
    entries = spec.get(key)
    if entries is None and key != "containers":
        return []
    if not isinstance(entries, list) or not all(isinstance(entry, Mapping) for entry in entries):
        raise _Unreadable
    if not entries and key == "containers":
        raise _Unreadable
    return entries


def _side(owner: Mapping[str, Any], side: str) -> ResourceAmounts:
    return _amounts(_mapping(owner.get("resources")).get(side))


def container_resources(container: Mapping[str, Any]) -> tuple[ResourceAmounts | None, ResourceAmounts | None]:
    """``(requests, limits)`` of one container."""
    try:
        resources = _mapping(container.get("resources"))
    except _Unreadable:
        return None, None
    return read_amounts(resources.get("requests")), read_amounts(resources.get("limits"))


_FIELDS = ("cpu_millicores", "memory_bytes")


def _pod_requests(spec: Mapping[str, Any]) -> ResourceAmounts:
    """What the scheduler reserves. The containers run together, with the sidecars. Each other init container
    runs before them, alone but for the sidecars that started earlier. So the pod needs the larger of the two."""
    totals: dict[str, int | None] = {}
    whole, overhead = _side(spec, "requests"), _amounts(spec.get("overhead"))
    for field in _FIELDS:
        sidecars = highest = 0
        for container in _containers(spec, "initContainers"):
            amount = getattr(_side(container, "requests"), field) or 0
            if container.get("restartPolicy") == "Always":
                sidecars += amount
                highest = max(highest, sidecars)
            else:
                highest = max(highest, sidecars + amount)
        running = sidecars + sum(getattr(_side(c, "requests"), field) or 0 for c in _containers(spec, "containers"))
        # An amount set on the pod itself replaces the sum of its containers.
        total = getattr(whole, field) or max(running, highest)
        totals[field] = (total + (getattr(overhead, field) or 0)) or None
    return ResourceAmounts(**totals)


def _pod_limits(spec: Mapping[str, Any]) -> ResourceAmounts:
    """What the running pod may use: the sum over its containers and sidecars. If one of them has no limit, the
    pod has none. An init container that has ended does not count, because the figure is compared with present use."""
    running = _containers(spec, "containers")
    running += [c for c in _containers(spec, "initContainers") if c.get("restartPolicy") == "Always"]
    whole, each = _side(spec, "limits"), [_side(container, "limits") for container in running]
    totals: dict[str, int | None] = {}
    for field in _FIELDS:
        amounts = [getattr(limits, field) for limits in each]
        summed = sum(amounts) if None not in amounts else None
        totals[field] = getattr(whole, field) or summed
    return ResourceAmounts(**totals)


def pod_resources(spec: object) -> tuple[ResourceAmounts | None, ResourceAmounts | None]:
    """``(requests, limits)`` of a whole pod, from its ``spec``."""

    def read(side) -> ResourceAmounts | None:
        try:
            return side(_mapping(spec))
        except _Unreadable:
            return None

    return read(_pod_requests), read(_pod_limits)
