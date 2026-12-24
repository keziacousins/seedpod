"""Which equivalent sizes may stand in for a refused one (DR-0061 decisions 2 and 3). Pure: no IO.

A provider reads its size list and hands it here. Clusters and instances share this one function. It
returns the equivalents to try, in the order given, and a reason for each one it skipped, so a failed
create can say why. It never ranks and never reorders.

The preferred size is not judged here. The provider always tries it first (DR-0061 decision 4, note of
2026-12-21), because the size lists are not reliable proof that a size is refused.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal

__all__ = [
    "Selection",
    "SizeInfo",
    "SkippedSize",
    "check_percent",
    "choose_size_key",
    "normalize_size_mapping",
    "parse_size_fallback",
    "price_increase_percent",
    "select_equivalents",
    "size_list",
    "within_price_limit",
]

# Prices are decimal dollars, such as 0.07143. A limit at exactly the price must pass, so the
# comparison is done in Decimal, and a difference below this is noise, not a difference.
_NOISE = Decimal("1e-9")


@dataclass(frozen=True, slots=True)
class SizeInfo:
    """One entry of the provider's size list, in the units the provider reports."""

    slug: str
    vcpus: int
    memory_mb: int
    disk_gb: int
    price_hourly: float | None
    available: bool = True
    regions: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class SkippedSize:
    slug: str
    reason: str


@dataclass(frozen=True, slots=True)
class Selection:
    kept: tuple[str, ...]
    skipped: tuple[SkippedSize, ...]


def check_percent(value: object, *, name: str = "max_price_increase_percent") -> float:
    """``value`` as a limit, or ``ValueError``. A limit is a number that is not negative, not infinite
    and not NaN. ``True`` is not a number here, although Python says it is."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name} must be a number, not {value!r}")
    if math.isnan(value) or math.isinf(value) or value < 0:
        raise ValueError(f"{name} must be a number that is zero or more, not {value!r}")
    return float(value)


def _size_slug(value: object, where: str) -> str:
    if not isinstance(value, str) or not value or value != value.strip() or any(c.isspace() for c in value):
        raise ValueError(f"{where}: {value!r} is not a droplet size (a name such as 's-4vcpu-8gb')")
    return value


def size_list(value: object) -> tuple[str, ...]:
    """A mapping value as an ordered tuple: a string is a list of one (DR-0061 decision 1)."""
    if isinstance(value, str):
        return (value,) if value else ()
    if isinstance(value, Sequence):
        return tuple(item for item in value if isinstance(item, str) and item)
    return ()


def choose_size_key(mapping: Mapping[str, object], cpu_cores: int, memory_gb: int) -> str | None:
    """The mapping key for a request: the exact key, else the closest one that is large enough, else None.
    One function, so that the create and the price backfill (DR-0075) choose the same size. The closest match
    is salvaged from v1's ``_find_closest_droplet_size``
    (reference-code/seedpod/seedpod/providers/digitalocean.py:168-193)."""
    exact = f"{cpu_cores},{memory_gb}"
    if size_list(mapping.get(exact)):
        return exact
    best_match: str | None = None
    best_score = float("inf")
    for key, value in mapping.items():
        try:
            available_cpu, available_mem = (int(part) for part in key.split(","))
        except ValueError:
            continue
        if available_cpu >= cpu_cores and available_mem >= memory_gb and size_list(value):
            score = (available_cpu - cpu_cores) + (available_mem - memory_gb)
            if score < best_score:
                best_score, best_match = score, key
    return best_match


def normalize_size_mapping(raw: object) -> dict[str, tuple[str, ...]]:
    """``node_size_mapping`` from ``config/providers/digitalocean.yml`` as ``{"cpu,memory_gb": (sizes...)}``,
    preferred size first (DR-0061 decision 1). A value is one size, or a non-empty list of sizes with none
    twice. Anything else raises ``ValueError`` naming the key. An absent mapping is an empty one."""
    if raw is None:
        return {}
    if not isinstance(raw, Mapping):
        raise ValueError(f"node_size_mapping must be a mapping of 'cpu,memory_gb' to a size or a list of sizes, not {raw!r}")
    result: dict[str, tuple[str, ...]] = {}
    for key, value in raw.items():
        where = f"node_size_mapping[{key!r}]"
        if isinstance(value, str):
            result[str(key)] = (_size_slug(value, where),)
        elif isinstance(value, (list, tuple)):
            if not value:
                raise ValueError(f"{where}: the list of sizes is empty; name at least one")
            sizes = tuple(_size_slug(item, where) for item in value)
            if len(set(sizes)) != len(sizes):
                raise ValueError(f"{where}: a size is listed twice in {list(sizes)!r}")
            result[str(key)] = sizes
        else:
            raise ValueError(f"{where}: must be a size or a list of sizes, not {value!r}")
    return result


def parse_size_fallback(raw: object) -> float:
    """``size_fallback`` from ``config/providers/digitalocean.yml`` as ``max_price_increase_percent``
    (DR-0061 decision 3). Absent means 0. A key other than that one, or a value that is not a number of
    zero or more, raises ``ValueError``: a typo here would otherwise leave the limit at 0 and say nothing."""
    if raw is None:
        return 0.0
    if not isinstance(raw, Mapping):
        raise ValueError(f"size_fallback must be a mapping with max_price_increase_percent, not {raw!r}")
    unknown = sorted(str(k) for k in raw if k != "max_price_increase_percent")
    if unknown:
        raise ValueError(f"size_fallback has keys that mean nothing: {unknown}; the only key is max_price_increase_percent")
    if "max_price_increase_percent" not in raw:
        return 0.0
    return check_percent(raw["max_price_increase_percent"], name="size_fallback.max_price_increase_percent")


def _decimal(value: float) -> Decimal:
    return Decimal(repr(float(value)))


def price_increase_percent(preferred_hourly: float, candidate_hourly: float) -> float | None:
    """How much dearer the candidate is, in percent, for a message. ``None`` when the preferred price is
    zero, because a percentage of nothing says nothing."""
    base = _decimal(preferred_hourly)
    if base == 0:
        return None
    return float((_decimal(candidate_hourly) - base) / base * 100)


def within_price_limit(preferred_hourly: float, candidate_hourly: float, max_increase_percent: float) -> bool:
    """True when the candidate costs at most ``max_increase_percent`` more than the preferred size.
    A candidate at exactly the limit passes: 0.08333 against 0.07143 is +16.66 %, and passes at 20;
    an equal price passes at 0. A preferred price of zero admits only a price of zero."""
    limit = check_percent(max_increase_percent)
    allowed = _decimal(preferred_hourly) * (100 + _decimal(limit)) / 100
    return _decimal(candidate_hourly) - allowed <= _NOISE


def _percent_text(preferred_hourly: float, candidate_hourly: float) -> str:
    pct = price_increase_percent(preferred_hourly, candidate_hourly)
    return f"{candidate_hourly:g} against {preferred_hourly:g} an hour" + (f", {pct:+.2f} %" if pct is not None else "")


def select_equivalents(
    *,
    preferred: str,
    candidates: Sequence[str],
    sizes: Mapping[str, SizeInfo],
    region: str,
    floor_vcpus: int,
    floor_memory_mb: int,
    max_price_increase_percent: float,
) -> Selection:
    """The candidates that may stand in for ``preferred`` in ``region``, in the order given.

    A candidate is skipped when it:
    - repeats the preferred size or an earlier candidate,
    - is not in the size list, is not ``available``, or does not list ``region``,
    - has fewer vCPUs, less memory or less disk than ``preferred``,
    - has fewer vCPUs or less memory than the floor (the mapping key, or the template size),
    - has no price, or costs more than ``max_price_increase_percent`` above ``preferred``.

    If ``preferred`` is not in the list, or has no price, there is nothing to compare with, so every
    candidate is skipped and says so. The first failing rule is the reason.
    """
    limit = check_percent(max_price_increase_percent)
    base = sizes.get(preferred)
    kept: list[str] = []
    skipped: list[SkippedSize] = []
    seen = {preferred}

    def skip(slug: str, reason: str) -> None:
        skipped.append(SkippedSize(slug, reason))

    for slug in candidates:
        if slug in seen:
            skip(slug, "listed twice, or the same as the preferred size")
            continue
        seen.add(slug)
        if base is None:
            skip(slug, f"the preferred size {preferred} is not in the size list, so there is nothing to compare with")
            continue
        if base.price_hourly is None:
            skip(slug, f"the preferred size {preferred} has no price in the size list")
            continue
        info = sizes.get(slug)
        if info is None:
            skip(slug, "not in the size list")
        elif not info.available:
            skip(slug, "not available")
        elif region not in info.regions:
            skip(slug, f"not offered in {region}")
        elif info.vcpus < base.vcpus:
            skip(slug, f"{info.vcpus} vCPUs, fewer than the preferred size's {base.vcpus}")
        elif info.memory_mb < base.memory_mb:
            skip(slug, f"{info.memory_mb} MB of memory, less than the preferred size's {base.memory_mb}")
        elif info.disk_gb < base.disk_gb:
            skip(slug, f"{info.disk_gb} GB of disk, less than the preferred size's {base.disk_gb}")
        elif info.vcpus < floor_vcpus:
            skip(slug, f"{info.vcpus} vCPUs, fewer than the {floor_vcpus} asked for")
        elif info.memory_mb < floor_memory_mb:
            skip(slug, f"{info.memory_mb} MB of memory, less than the {floor_memory_mb} MB asked for")
        elif info.price_hourly is None:
            skip(slug, "no price in the size list")
        elif not within_price_limit(base.price_hourly, info.price_hourly, limit):
            skip(
                slug,
                f"costs more than the limit of +{limit:g} % ({_percent_text(base.price_hourly, info.price_hourly)})",
            )
        else:
            kept.append(slug)
    return Selection(kept=tuple(kept), skipped=tuple(skipped))
