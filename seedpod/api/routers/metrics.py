"""``GET /api/metrics`` -- what the instances and clusters a key may read are using now, and for the last hour
(DR-0063 decision 7).

The figures come from the ``MetricsCollector``'s memory (``app.metrics``). This handler reads the database
once, in one short transaction, to find which instances and clusters the key may see, and does no IO to an
instance or a cluster. It does not use the SSE hub: the hub scopes by environment only (DR-0010), and an
instance is visible only to its own key.

**Visibility is the existing rule, not a copy of it.** The list answers filter exactly as ``GET /api/instances``
and ``GET /api/clusters`` do (an instance: its owner, or a ``*`` key, and the key's environment; a cluster: the
key's environment), minus what is ``destroyed``, which has nothing to read. ``?instance=`` and ``?cluster=``
use the functions the single-item routes use (``_in_scope``, ``_cluster_in_scope``), so another key's instance
is 404 here as it is there, and a resource of another environment is 403. There is no new permission: the
instances need ``instances:read``, the clusters ``clusters:read``. A key with only one of them gets only that
part, and a key with neither gets 403.

A failure is never an absence: an entity the key may see and that has no fresh reading is listed with
``current: null``, which the UI shows as "no data".
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status

from seedpod.api.auth import get_current_api_key
from seedpod.api.deps import get_app
from seedpod.api.permissions import has_permission
from seedpod.api.routers.clusters import _cluster_in_scope
from seedpod.api.routers.instances import _in_scope, _owns
from seedpod.core.environment_scope import environment_admits
from seedpod.core.metrics import MachineFigures, WorkloadFigures
from seedpod.data.repositories import ApiKeyRow, ClusterRow, InstanceRow
from seedpod.runtime.metrics import MetricsCollector, Point, machine_columns, workload_columns

__all__ = ["router"]

router = APIRouter(tags=["metrics"])


def _iso(t: float | None) -> str | None:
    return datetime.fromtimestamp(t, UTC).isoformat() if t is not None else None


def _machine(figures: MachineFigures | WorkloadFigures | None) -> dict[str, Any] | None:
    if not isinstance(figures, MachineFigures):
        return None
    return {
        "cpu_percent": figures.cpu_percent,
        "load1": figures.load1,
        "memory_percent": figures.memory_percent,
        "memory_used_bytes": figures.memory_used_bytes,
        "memory_total_bytes": figures.memory_total_bytes,
        "swap_percent": figures.swap_percent,
        "swap_used_bytes": figures.swap_used_bytes,
        "swap_total_bytes": figures.swap_total_bytes,  # 0 means the machine has no swap; null means no data
        "pressure_percent": figures.pressure_percent,
        "disk_percent": figures.disk_percent,
        "disk_used_bytes": figures.disk_used_bytes,
        "disk_total_bytes": figures.disk_total_bytes,
    }


def _workload(figures: MachineFigures | WorkloadFigures | None) -> dict[str, Any] | None:
    if not isinstance(figures, WorkloadFigures):
        return None
    return {
        "cpu_millicores": figures.cpu_millicores,
        "memory_bytes": figures.memory_bytes,
        "swap_bytes": figures.swap_bytes,
    }


def _entry(
    collector: MetricsCollector, key: tuple[str, ...], now: float, *,
    figures: Callable[[Any], dict[str, Any] | None], columns: Callable[[list[Point]], dict[str, list]],
    with_series: bool = True,
) -> dict[str, Any]:
    current, sampled_at = collector.current(key, now)
    entry = {"current": figures(current), "sampled_at": _iso(sampled_at)}
    if with_series:
        entry["series"] = columns(collector.points(key))
    return entry


def _instance_entry(collector: MetricsCollector, row: InstanceRow, now: float) -> dict[str, Any]:
    return {
        "id": row.id, "slug": row.slug, "status": row.status, "environment": row.environment,
        "provider": row.provider, "template": row.template, "vcpu": row.vcpu, "memory_mb": row.memory_mb,
        **_entry(collector, ("instance", row.id), now, figures=_machine, columns=machine_columns),
    }


def _cluster_entry(
    collector: MetricsCollector, row: ClusterRow, now: float, *, detail: bool, namespace: str | None, pod: str | None
) -> dict[str, Any]:
    nodes = collector.node_names(row.id)
    reporting = [n for n in nodes if collector.current(("node", row.id, n), now)[0] is not None]
    entry: dict[str, Any] = {
        "id": row.id, "slug": row.slug, "name": row.name, "status": row.status, "environment": row.environment,
        "provider": row.provider, "node_count": row.node_count,
        "nodes_total": len(nodes), "nodes_reporting": len(reporting),
        **_entry(collector, ("cluster", row.id), now, figures=_machine, columns=machine_columns),
    }
    if not detail:
        return entry
    allocatable = collector.allocatable(row.id)
    entry["allocatable"] = allocatable.as_dict() if allocatable else None
    entry["nodes"] = [
        {"name": n, **_entry(collector, ("node", row.id, n), now, figures=_machine, columns=machine_columns)}
        for n in nodes
    ]
    # The hour's series of a pod or container is sent only when one pod is asked for (`pod=`). A cluster has as
    # many pods as it likes, so without that an answer would grow with the cluster; with it, one pod and its
    # containers, and a container count that the parser caps at 64.
    with_series = pod is not None
    pods = []
    for ns, name in collector.pod_keys(row.id):
        if (namespace is not None and ns != namespace) or (pod is not None and name != pod):
            continue
        pods.append({
            "namespace": ns, "name": name,
            **_entry(collector, ("pod", row.id, ns, name), now, figures=_workload, columns=workload_columns, with_series=with_series),
            "containers": [
                {
                    "name": c,
                    **_entry(
                        collector, ("container", row.id, ns, name, c), now,
                        figures=_workload, columns=workload_columns, with_series=with_series,
                    ),
                }
                for c in collector.container_names(row.id, ns, name)
            ],
        })
    entry["pods"] = pods
    return entry


def _refuse(scope: str) -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, f"Insufficient permissions for operation: {scope}")


@router.get("/metrics")
async def get_metrics(
    request: Request,
    instance: str | None = None,
    cluster: str | None = None,
    namespace: str | None = None,
    pod: str | None = None,
    api_key: ApiKeyRow = Depends(get_current_api_key),  # noqa: B008
) -> dict[str, Any]:
    """Without a parameter: every instance and cluster the key may read, each with its current figures and the
    hour's series. ``?instance=<id or slug>`` or ``?cluster=<id or slug>``: that one, with the same 404 and 403
    as ``GET /api/instances/{id}`` and ``GET /api/clusters/{id}``. A cluster asked for by itself also has its
    nodes, what those can give to pods (``allocatable``), its pods and their containers (current figures only), and ``namespace`` and ``pod`` narrow the pods;
    the hour's series of pods and containers is in the answer only when ``pod`` is given, so that an answer cannot
    grow with the number of pods."""
    app = get_app(request)
    can_instances = has_permission(api_key.permissions, "instances:read")
    can_clusters = has_permission(api_key.permissions, "clusters:read")
    if not (can_instances or can_clusters):
        raise _refuse("instances:read or clusters:read")
    if instance is not None and cluster is not None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "ask for one instance or one cluster, not both")
    if (namespace is not None or pod is not None) and cluster is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "namespace and pod go with cluster")
    if pod is not None and namespace is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "pod needs namespace")
    collector: MetricsCollector = app.metrics
    instances: list[InstanceRow] = []
    clusters: list[ClusterRow] = []
    detail = False
    if instance is not None:
        if not can_instances:
            raise _refuse("instances:read")
        async with app.uow() as tx:
            instances = [_in_scope(app, tx, api_key, instance)]
    elif cluster is not None:
        if not can_clusters:
            raise _refuse("clusters:read")
        clusters = [await _cluster_in_scope(app, api_key, cluster)]
        detail = True
    else:
        if can_instances:
            async with app.uow() as tx:
                rows = app.repos.instances.list_all(tx)
            instances = [
                r for r in rows
                if r.status != "destroyed" and _owns(api_key, r) and environment_admits(api_key.environment, r.environment)
            ]
        if can_clusters:
            rows = await app.services.clusters.list(show_destroyed=False)
            clusters = [r for r in rows if environment_admits(api_key.environment, r.environment)]
    now = app.clock.now()
    t = now.timestamp()
    return {
        "now": now.isoformat(),
        "collecting": collector.running,
        "interval_seconds": collector.interval,
        "window_seconds": collector.window_seconds,
        "instances": [_instance_entry(collector, r, t) for r in instances],
        "clusters": [_cluster_entry(collector, r, t, detail=detail, namespace=namespace, pod=pod) for r in clusters],
    }
