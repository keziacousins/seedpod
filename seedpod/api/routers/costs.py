"""``GET /api/costs`` -- what the clusters and instances a key may read cost, by month (DR-0075 decision 5).

Nothing is stored: each answer is worked out from the state audits (``core/costs.py``), in one short read
transaction. Visibility and permissions are those of ``GET /api/metrics``, but with destroyed items too,
because they cost money while they lived. Only billed providers appear.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status

from seedpod.api.auth import get_current_api_key
from seedpod.api.costing import Costing, cluster_costings, cluster_selected_name, instance_costings
from seedpod.api.deps import get_app
from seedpod.api.permissions import has_permission
from seedpod.api.routers.instances import _owns
from seedpod.core import costs
from seedpod.core.environment_scope import environment_admits
from seedpod.data.repositories import ApiKeyRow, ClusterRow, InstanceRow

__all__ = ["router"]

router = APIRouter(tags=["costs"])

_MAX_MONTHS = 24
_DECIMALS = 6


@dataclass(frozen=True, slots=True)
class _Machine:
    kind: str  # "cluster" | "instance"
    row: ClusterRow | InstanceRow
    costing: Costing


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _item(machine: _Machine, month: str, now: datetime) -> dict[str, Any]:
    row, costing = machine.row, machine.costing
    cluster = machine.kind == "cluster"
    return {
        "kind": machine.kind,
        "id": row.id,
        "name": row.name if cluster else row.slug,
        "slug": row.slug,
        "status": row.status,
        "environment": row.environment,
        "repository": row.repository if cluster else None,
        "branch": row.branch if cluster else None,
        "template": None if cluster else row.template,
        "created_by": costing.created_by,
        "provider": row.provider,
        "size": cluster_selected_name(row) if cluster else row.provider_size,
        "hourly_price": costing.hourly_price,
        "price_estimated": costing.estimated,
        "running": costing.running,
        "started_at": _iso(costing.spans[0].start),
        "ended_at": None if costing.running else _iso(costing.spans[-1].end),
        "hours": round(costs.month_hours(costing.spans, month, now), 4),
        "cost": costing.month_cost(month, now),
    }


def _in_month(machines: list[_Machine], month: str, now: datetime) -> list[_Machine]:
    return [m for m in machines if costs.exists_in_month(m.costing.spans, month, now)]


def _total(month: str, machines: list[_Machine], now: datetime) -> dict[str, Any]:
    sums = {"cluster": 0.0, "instance": 0.0}
    estimated, unpriced = False, 0
    for machine in _in_month(machines, month, now):
        cost = machine.costing.month_cost(month, now)
        if cost is None:
            unpriced += 1
            continue
        sums[machine.kind] += cost
        estimated = estimated or machine.costing.estimated
    return {
        "month": month,
        "cost": round(sums["cluster"] + sums["instance"], _DECIMALS),
        "clusters": round(sums["cluster"], _DECIMALS),
        "instances": round(sums["instance"], _DECIMALS),
        "estimated": estimated,
        "unpriced": unpriced,
    }


@router.get("/costs")
async def get_costs(
    request: Request,
    month: str | None = None,
    api_key: ApiKeyRow = Depends(get_current_api_key),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    can_instances = has_permission(api_key.permissions, "instances:read")
    can_clusters = has_permission(api_key.permissions, "clusters:read")
    if not (can_instances or can_clusters):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Insufficient permissions for operation: instances:read or clusters:read"
        )
    now = app.clock.now()
    if month is None:
        month = costs.month_of(now)
    else:
        try:
            month = costs.parse_month(month)
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc

    clusters: list[ClusterRow] = []
    if can_clusters:
        rows = await app.services.clusters.list(show_destroyed=True)
        clusters = [r for r in rows if environment_admits(api_key.environment, r.environment)]
    async with app.uow() as tx:
        instances: list[InstanceRow] = []
        if can_instances:
            instances = [
                r for r in app.repos.instances.list_all(tx)
                if _owns(api_key, r) and environment_admits(api_key.environment, r.environment)
            ]
        cluster_costs = cluster_costings(app, tx, clusters)
        instance_costs = instance_costings(app, tx, instances)

    machines = [_Machine("cluster", r, cluster_costs[r.id]) for r in clusters]
    machines += [_Machine("instance", r, instance_costs[r.id]) for r in instances]
    machines = [m for m in machines if m.costing.billed and m.costing.spans]
    running = [m for m in machines if m.costing.running]
    months: tuple[str, ...] = ()
    if machines:
        first = min(m.costing.spans[0].start for m in machines)
        months = costs.months_between(first, now, limit=_MAX_MONTHS)
    items = [_item(m, month, now) for m in _in_month(machines, month, now)]
    return {
        "now": now.isoformat(),
        "currency": "USD",
        "month": month,
        "rate_per_hour": round(sum(m.costing.hourly_price or 0.0 for m in running), _DECIMALS),
        "rate_estimated": any(m.costing.estimated and m.costing.hourly_price is not None for m in running),
        "running": len(running),
        "running_unpriced": sum(m.costing.hourly_price is None for m in running),
        "months": [_total(name, machines, now) for name in months],
        "items": sorted(items, key=lambda item: item["started_at"], reverse=True),
    }
