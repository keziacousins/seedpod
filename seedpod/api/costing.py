"""From rows and audits to what the API says about cost and size (DR-0075). DB reads only; the arithmetic
is ``core/costs.py``.

Audits are read in one query per table for all the rows asked about, never one per row, and never with their
``context``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from seedpod.core import costs
from seedpod.core.instance_template import InstanceTemplate
from seedpod.core.records import Origin
from seedpod.data.repositories import ClusterRow, InstanceRow, LifecycleRow

__all__ = [
    "Costing",
    "cluster_costings",
    "cluster_fields",
    "cluster_node_size",
    "instance_costings",
    "instance_fields",
]

_DECIMALS = 6  # a price has five (0.07143)


@dataclass(frozen=True, slots=True)
class Costing:
    billed: bool
    hourly_price: float | None  # None: not billed, or not known
    estimated: bool
    spans: tuple[costs.Span, ...]
    cap_hours: float | None
    created_by: str | None

    def cost(self, now: datetime) -> float | None:
        if self.hourly_price is None:
            return None
        return round(costs.life_cost(self.spans, now, self.hourly_price, self.cap_hours), _DECIMALS)

    def month_cost(self, month: str, now: datetime) -> float | None:
        if self.hourly_price is None:
            return None
        return round(costs.month_cost(self.spans, month, now, self.hourly_price, self.cap_hours), _DECIMALS)

    @property
    def running(self) -> bool:
        return any(span.end is None for span in self.spans)


def _costing(
    provider: str, price: float | None, estimated: bool, life: costs.Life, audits: Sequence[LifecycleRow]
) -> Costing:
    billed = costs.is_billed(provider)
    price = costs.usable_price(price) if billed else None
    steps = [costs.Step(a.at, a.from_state, a.to_state, a.event) for a in audits]
    born = next((a for a in audits if a.from_state == "new"), None)
    return Costing(
        billed=billed, hourly_price=price, estimated=estimated and price is not None,
        spans=costs.machine_spans(life, steps), cap_hours=costs.monthly_cap_hours(provider),
        created_by=born.actor if born else None,
    )


def cluster_costings(app: Any, tx: Any, rows: Sequence[ClusterRow]) -> dict[str, Costing]:
    ids = [row.id for row in rows]
    audits = app.repos.cluster_state_audits.lifecycle(tx, ids)
    undone = app.workflow_steps.undone_creates(tx, ids)
    return {
        row.id: _costing(
            row.provider, row.hourly_price, row.price_estimated,
            costs.Life(
                created_at=row.created_at,
                destroyed_at=row.updated_at if row.status == "destroyed" else None,
                allocated=bool(row.provider_resources),
                discovered=row.origin == Origin.DISCOVERED,
                undone_at=tuple(undone.get(row.id, ())),
            ),
            audits.get(row.id, ()),
        )
        for row in rows
    }


def instance_costings(app: Any, tx: Any, rows: Sequence[InstanceRow]) -> dict[str, Costing]:
    ids = [row.id for row in rows]
    audits = app.repos.instance_state_audits.lifecycle(tx, ids)
    undone = app.workflow_steps.undone_creates(tx, ids)
    return {
        row.id: _costing(
            row.provider, row.hourly_price, False,  # an instance's price comes from its template
            costs.Life(
                created_at=row.created_at,
                destroyed_at=(row.destroyed_at or row.updated_at) if row.status == "destroyed" else None,
                allocated=bool(row.resource_ids),
                undone_at=tuple(undone.get(row.id, ())),
            ),
            audits.get(row.id, ()),
        )
        for row in rows
    }


def _size(name: str | None, vcpu: int | None, memory_mb: int | None, disk_gb: int | None) -> dict[str, Any] | None:
    if name is None and vcpu is None and memory_mb is None and disk_gb is None:
        return None
    return {"name": name, "vcpu": vcpu, "memory_mb": memory_mb, "disk_gb": disk_gb}


def cluster_selected_name(row: ClusterRow) -> str | None:
    size = row.provider_config.get("size")
    return size if isinstance(size, str) and size else None


def cluster_node_size(row: ClusterRow) -> dict[str, Any]:
    spec = row.provider_config.get("node_specification")
    requested = None
    if isinstance(spec, Mapping):
        memory_gb = costs.usable_count(spec.get("memory_gb"))
        requested = _size(
            None, costs.usable_count(spec.get("cpu_cores")), memory_gb * 1024 if memory_gb else None,
            costs.usable_count(spec.get("disk_gb")),
        )
    selected = _size(cluster_selected_name(row), row.size_vcpu, row.size_memory_mb, row.size_disk_gb)
    return {"requested": requested, "selected": selected}


def _money(costing: Costing, now: datetime) -> dict[str, Any]:
    return {
        "billed": costing.billed,
        "hourly_price": costing.hourly_price,
        "price_estimated": costing.estimated,
        "cost": costing.cost(now),
    }


def cluster_fields(row: ClusterRow, costing: Costing, now: datetime) -> dict[str, Any]:
    money = _money(costing, now)
    return {
        "node_size": cluster_node_size(row),
        **money,
        # DR-0075 decision 7: the two old fields, with real values, and 0 when not known.
        "cost_per_hour": money["hourly_price"] or 0.0,
        "total_cost": money["cost"] or 0.0,
    }


def instance_fields(
    row: InstanceRow, costing: Costing, now: datetime, templates: Mapping[str, InstanceTemplate]
) -> dict[str, Any]:
    template = templates.get(row.template)
    size = template.sizes.get(row.size) if template else None
    return {
        "node_size": {
            "requested": _size(row.size, row.vcpu, row.memory_mb, size.disk_gb if size else None),
            "selected": _size(row.provider_size, row.size_vcpu, row.size_memory_mb, row.size_disk_gb),
        },
        **_money(costing, now),
    }
