"""What a machine costs (DR-0075). Pure: no IO, no clock.

Nothing accrues. The cost is worked out from the state audits each time it is asked for, so no tick can be
missed or counted twice. A machine's life is a set of spans of time. The price per hour multiplies the hours
in each calendar month (UTC), with the provider's monthly cap, and a life's cost is the sum of its months.
"""

from __future__ import annotations

import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

__all__ = [
    "DIGITALOCEAN_MONTHLY_HOURS",
    "Life",
    "Span",
    "Step",
    "is_billed",
    "life_cost",
    "machine_spans",
    "month_bounds",
    "month_cost",
    "month_hours",
    "month_of",
    "months_between",
    "monthly_cap_hours",
    "parse_month",
    "usable_count",
    "usable_price",
    "exists_in_month",
]

# DigitalOcean bills at most 672 hours of a droplet in a month (28 days).
DIGITALOCEAN_MONTHLY_HOURS = 672.0

# These providers run machines that nobody pays for by the hour.
_UNBILLED = frozenset({"tart", "kind", "orbstack"})

# The events that say a machine now exists. The names are the audit table's `event` column.
ALLOCATION_EVENTS = frozenset({"InfraAllocated", "InstanceResourcesAllocated"})

# A row in one of these states has a machine, so a missing allocation row does not lose the span.
_MACHINE_STATES = frozenset({"active", "unmanaged", "zombie"})

_MONTH = re.compile(r"[0-9]{4}-(0[1-9]|1[0-2])")


def usable_price(value: object) -> float | None:
    """A price per hour, or None. Never 0: a price that is not known is not a free machine."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or value <= 0:
        return None
    return float(value)


def usable_count(value: object) -> int | None:
    """A number of vCPUs, or of MB or GB, or None."""
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        return None
    return value


def is_billed(provider: str) -> bool:
    return provider not in _UNBILLED


def monthly_cap_hours(provider: str) -> float | None:
    return DIGITALOCEAN_MONTHLY_HOURS if provider == "digitalocean" else None


@dataclass(frozen=True, slots=True)
class Step:
    """One state audit row, only the columns a cost needs."""

    at: datetime
    from_state: str
    to_state: str
    event: str


@dataclass(frozen=True, slots=True)
class Life:
    """What the row of a cluster or an instance knows, which the audits may not."""

    created_at: datetime
    # The row says `destroyed`: when. It closes a span whose audit row is missing.
    destroyed_at: datetime | None = None
    # The row records provider resource ids, so a machine was made.
    allocated: bool = False
    # A discovered cluster: seedpod did not make it, so it exists from the birth of the row.
    discovered: bool = False
    # When a provision run that undid its create step ended (DR-0073: nothing is left).
    undone_at: tuple[datetime, ...] = ()


@dataclass(frozen=True, slots=True)
class Span:
    start: datetime
    end: datetime | None  # None: the machine exists now


def machine_spans(life: Life, steps: Sequence[Step]) -> tuple[Span, ...]:
    """The spans in which the machine existed, oldest first. ``steps`` are in the order they were written."""
    born = any(step.from_state == "new" for step in steps)
    # No birth row: the row is older than its audit table, so it is read from the row itself.
    open_at = life.created_at if life.discovered or (life.allocated and not born) else None
    had_machine = open_at is not None
    spans: list[Span] = []

    def close(at: datetime) -> None:
        nonlocal open_at
        if open_at is not None:
            spans.append(Span(open_at, max(at, open_at)))
            open_at = None

    marks: list[tuple[datetime, int, Step | None]] = [(step.at, 0, step) for step in steps]
    marks += [(at, 1, None) for at in life.undone_at]
    for at, _, step in sorted(marks, key=lambda mark: mark[:2]):  # stable: equal times keep their order
        if step is None or step.to_state == "destroyed":
            close(at)
        elif (
            step.event in ALLOCATION_EVENTS
            or step.to_state in _MACHINE_STATES
            # Out of `destroyed`: the machine still runs. A row that never had one stays at nothing.
            or (step.from_state == "destroyed" and had_machine)
        ):
            if open_at is None:
                open_at = at
            had_machine = True
    if life.destroyed_at is not None:
        close(life.destroyed_at)
    if open_at is not None:
        spans.append(Span(open_at, None))
    return tuple(spans)


def month_of(at: datetime) -> str:
    at = at.astimezone(UTC)
    return f"{at.year:04d}-{at.month:02d}"


def parse_month(value: str) -> str:
    """``value`` if it is ``YYYY-MM`` of a year that has a next month, else ``ValueError``."""
    if not _MONTH.fullmatch(value) or not 1 <= int(value[:4]) <= 9998:
        raise ValueError(f"a month is YYYY-MM, not {value!r}")
    return value


def month_bounds(month: str) -> tuple[datetime, datetime]:
    year, number = int(month[:4]), int(month[5:])
    start = datetime(year, number, 1, tzinfo=UTC)
    end = datetime(year + number // 12, number % 12 + 1, 1, tzinfo=UTC)
    return start, end


def months_between(first: datetime, now: datetime, *, limit: int) -> tuple[str, ...]:
    """Every month from ``first``'s to ``now``'s, newest first, at most ``limit``."""
    year, number = now.astimezone(UTC).year, now.astimezone(UTC).month
    oldest = month_of(first)
    months: list[str] = []
    while len(months) < limit and f"{year:04d}-{number:02d}" >= oldest:
        months.append(f"{year:04d}-{number:02d}")
        year, number = (year, number - 1) if number > 1 else (year - 1, 12)
    return tuple(months)


def month_hours(spans: Sequence[Span], month: str, now: datetime) -> float:
    """The hours of ``month`` in which the machine existed, up to ``now``. Not capped."""
    start, end = month_bounds(month)
    seconds = 0.0
    for span in spans:
        low = max(span.start, start)
        high = min(span.end or now, end, now)
        seconds += max((high - low).total_seconds(), 0.0)
    return seconds / 3600


def exists_in_month(spans: Sequence[Span], month: str, now: datetime) -> bool:
    """True also for a machine that has existed for no time at all yet."""
    start, end = month_bounds(month)
    for span in spans:
        last = min(span.end or now, now)
        if span.start < end and span.start <= now and (last > start or span.start >= start):
            return True
    return False


def month_cost(spans: Sequence[Span], month: str, now: datetime, price: float, cap_hours: float | None) -> float:
    """What the machine costs in ``month``. The cap is per machine per month, on all its spans together."""
    hours = month_hours(spans, month, now)
    return price * (hours if cap_hours is None else min(hours, cap_hours))


def life_cost(spans: Sequence[Span], now: datetime, price: float, cap_hours: float | None) -> float:
    """The sum of the months, so that it agrees with them."""
    if not spans:
        return 0.0
    first = min(span.start for span in spans)
    months = months_between(first, now, limit=12 * 1000)
    return sum(month_cost(spans, month, now, price, cap_hours) for month in months)
