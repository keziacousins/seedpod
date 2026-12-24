"""``core/costs.py`` (DR-0075): spans from audit rows, months, and the monthly cap. Pure."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from seedpod.core import costs
from seedpod.core.costs import Life, Span, Step, machine_spans

T0 = datetime(2026, 3, 1, tzinfo=UTC)


def h(hours: float) -> datetime:
    return T0 + timedelta(hours=hours)


def step(hours: float, from_state: str, to_state: str, event: str = "E") -> Step:
    return Step(h(hours), from_state, to_state, event)


def life(**over) -> Life:
    return Life(**{"created_at": T0, **over})


BIRTH = step(0, "new", "provisioning", "CreateRequested")
ALLOCATED = step(1, "provisioning", "provisioning", "InfraAllocated")
ACTIVE = step(2, "provisioning", "active", "ProvisionSucceeded")
DESTROYING = step(3, "active", "destroying")
DESTROYED = step(4, "destroying", "destroyed")


def test_a_span_starts_at_the_allocation_and_ends_on_entry_to_destroyed():
    assert machine_spans(life(), [BIRTH, ALLOCATED, ACTIVE, DESTROYING, DESTROYED]) == (Span(h(1), h(4)),)


def test_an_instance_allocation_starts_a_span_too():
    allocated = step(1, "provisioning", "provisioning", "InstanceResourcesAllocated")
    assert machine_spans(life(), [BIRTH, allocated]) == (Span(h(1), None),)


def test_no_allocation_no_machine_no_span():
    failed = step(2, "provisioning", "failed", "ProvisionFailed")
    later = step(5, "failed", "destroyed")
    assert machine_spans(life(), [BIRTH, failed, later]) == ()


def test_a_missing_allocation_row_is_covered_by_the_first_state_that_has_a_machine():
    assert machine_spans(life(), [BIRTH, ACTIVE, DESTROYED]) == (Span(h(2), h(4)),)


def test_duplicate_rows_count_once():
    assert machine_spans(life(), [BIRTH, ALLOCATED, ALLOCATED, ACTIVE, DESTROYED, DESTROYED]) == (Span(h(1), h(4)),)


def test_a_zombie_reopens_the_span():
    zombie = step(10, "destroyed", "zombie", "InfraRunningObserved")
    again = step(12, "destroying", "destroyed")
    assert machine_spans(life(), [BIRTH, ALLOCATED, DESTROYED, zombie, again]) == (Span(h(1), h(4)), Span(h(10), h(12)))


def test_leaving_destroyed_any_way_reopens_the_span_of_a_row_that_had_a_machine():
    scheduled = step(10, "destroyed", "destroy-scheduled", "DestroyRequested")
    assert machine_spans(life(), [BIRTH, ALLOCATED, DESTROYED, scheduled]) == (Span(h(1), h(4)), Span(h(10), None))


def test_leaving_destroyed_gives_a_row_that_never_had_a_machine_nothing():
    scheduled = step(10, "destroyed", "destroy-scheduled", "DestroyRequested")
    assert machine_spans(life(), [BIRTH, step(4, "failed", "destroyed"), scheduled]) == ()


def test_a_done_undo_ends_the_span_and_a_retry_starts_another():
    failed = step(3, "provisioning", "failed", "ProvisionFailed")
    retry = step(8, "failed", "provisioning", "RetryRequested")
    again = step(9, "provisioning", "provisioning", "InfraAllocated")
    spans = machine_spans(life(undone_at=(h(2.5),)), [BIRTH, ALLOCATED, failed, retry, again])
    assert spans == (Span(h(1), h(2.5)), Span(h(9), None))


def test_a_failed_provision_without_a_done_undo_keeps_the_machine():
    failed = step(3, "provisioning", "failed", "ProvisionFailed")
    assert machine_spans(life(), [BIRTH, ALLOCATED, failed]) == (Span(h(1), None),)


def test_a_discovered_cluster_starts_at_its_birth():
    born = step(0, "new", "unmanaged", "Discovered")
    assert machine_spans(life(discovered=True), [born]) == (Span(T0, None),)


@pytest.mark.parametrize(("destroyed_at", "end"), [(h(9), h(9)), (None, None)])
def test_a_row_older_than_its_audit_table_is_read_from_the_row(destroyed_at, end):
    assert machine_spans(life(allocated=True, destroyed_at=destroyed_at), []) == (Span(T0, end),)


def test_an_old_row_with_only_its_last_audit_row_starts_at_its_creation():
    assert machine_spans(life(allocated=True), [DESTROYED]) == (Span(T0, h(4)),)


def test_an_old_row_that_never_had_a_machine_costs_nothing():
    assert machine_spans(life(destroyed_at=h(9)), []) == ()


def test_a_destroyed_row_whose_audit_row_is_missing_still_ends():
    assert machine_spans(life(destroyed_at=h(9)), [BIRTH, ALLOCATED]) == (Span(h(1), h(9)),)


# ---- months, cap, cost ----


def test_month_bounds_and_parse():
    assert costs.month_bounds("2026-12") == (datetime(2026, 12, 1, tzinfo=UTC), datetime(2027, 1, 1, tzinfo=UTC))
    assert costs.parse_month("2026-02") == "2026-02"
    for bad in ("2026-13", "2026-00", "2026-2", "26-02", "", "2026-02-01", "0000-01", "9999-01", "２０２６-02"):
        with pytest.raises(ValueError):
            costs.parse_month(bad)


def test_months_are_utc_newest_first_without_gaps_and_limited():
    now = datetime(2027, 2, 3, tzinfo=UTC)
    assert costs.months_between(datetime(2026, 11, 30, tzinfo=UTC), now, limit=24) == ("2027-02", "2027-01", "2026-12", "2026-11")
    assert len(costs.months_between(datetime(2020, 1, 1, tzinfo=UTC), now, limit=24)) == 24


def test_a_span_is_split_at_the_month_boundary():
    spans = (Span(datetime(2026, 3, 31, 22, tzinfo=UTC), datetime(2026, 4, 1, 3, tzinfo=UTC)),)
    now = datetime(2026, 5, 1, tzinfo=UTC)
    assert (costs.month_hours(spans, "2026-03", now), costs.month_hours(spans, "2026-04", now)) == (2, 3)
    assert costs.life_cost(spans, now, 0.5, 672) == 2.5


def test_the_cap_is_per_machine_per_month_and_the_life_is_the_sum_of_its_months():
    now = datetime(2026, 5, 1, tzinfo=UTC)
    two_spans = (Span(T0, h(400)), Span(h(401), None))  # March: 743 hours of 744
    assert costs.month_cost(two_spans, "2026-03", now, 1.0, 672) == 672
    assert costs.month_cost(two_spans, "2026-04", now, 1.0, 672) == 672  # April has 720
    assert costs.life_cost(two_spans, now, 1.0, 672) == 1344
    assert costs.month_cost(two_spans, "2026-03", now, 1.0, None) == 743


def test_nothing_is_counted_after_now():
    spans = (Span(T0, None),)
    assert costs.month_hours(spans, "2026-03", h(5)) == 5
    assert costs.month_hours(spans, "2026-04", h(5)) == 0


def test_a_machine_exists_in_a_month_also_before_it_has_any_hours():
    now = h(0)
    assert costs.exists_in_month((Span(T0, None),), "2026-03", now)
    assert not costs.exists_in_month((Span(T0, None),), "2026-02", now)
    ended_at_the_boundary = (Span(datetime(2026, 2, 28, tzinfo=UTC), T0),)
    assert costs.exists_in_month(ended_at_the_boundary, "2026-02", h(9))
    assert not costs.exists_in_month(ended_at_the_boundary, "2026-03", h(9))


@pytest.mark.parametrize("value", [None, True, False, -1, 0, float("nan"), float("inf"), "0.5", [1]])
def test_an_unusable_price_is_not_known_never_zero(value):
    assert costs.usable_price(value) is None


@pytest.mark.parametrize("value", [None, True, -1, 0, 1.5, "4", float("nan")])
def test_an_unusable_count_is_not_known(value):
    assert costs.usable_count(value) is None


def test_who_bills():
    assert costs.is_billed("digitalocean") and costs.monthly_cap_hours("digitalocean") == 672
    assert not any(costs.is_billed(p) for p in ("tart", "kind", "orbstack"))
