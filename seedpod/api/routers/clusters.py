"""``seedpod/api/routers/clusters.py`` -- the cluster-facing router (Round 6,
api-clusters component). Thin HTTP over ``ClusterService`` (``seedpod/app/
services/cluster_service.py``, a previous, already-committed/tested component):
every handler here does request -> service call -> response shaping, never its
own ``Dispatcher.apply()``/``uow`` write. DR-0008 discipline: the only ``uow()``
blocks opened directly in THIS module are short, DB-only reads (the
``GET .../deployments``/``GET .../audit`` list queries) -- every state change
(destroy/extend/rehabilitate) and every provider-plane read (pods/pod
details/logs/events) already lives inside ``ClusterService`` itself, which the
DR-0008 module docstring and ``tests/app/test_services_cluster.py`` both pin as
uow-closed-before-IO; this router adds no transaction of its own around those
calls.

Salvaged request/response shapes from ``reference-code/seedpod/seedpod/api/
clusters.py`` (``list_clusters`` :119, ``get_cluster`` :195, ``extend_cluster_ttl``
:343, ``destroy_cluster`` :422, ``rehabilitate_cluster`` :875, ``get_cluster_pods``
:1202, ``get_pod_details`` :1303, ``get_pod_logs`` :1401, ``get_cluster_events``
:1497, ``get_cluster_deployments`` :1600, ``get_cluster_audit_history`` :1128),
adapted to v2 field names per ui-contract and DR-0002 ("we own the UI, so the SPA
adapts to the clean v2 contract -- no compatibility shims"):

- ``GET /api/clusters`` returns ``{"clusters": [...]}`` (v1 returned a bare
  ``list[ClusterResponse]``) -- DR-0017's uniform collection-envelope rule, and
  every other collection response here (``pods``/``events``/``deployments``/
  ``audit``) follows the SAME convention, matching this package's own committed
  siblings (``deployments.py``'s ``{"deployments": [...]}}``, ``workflows.py``'s
  ``{"workflows": [...]}}``, ``timers.py``'s ``{"timers": [...]}}``).
- ``environment`` (v1's overloaded managed/discovered *and* deployment-env field)
  splits per DR-0013: ``ClusterRow.origin`` (managed|discovered, the DELETE force
  gate's field -- ui-contract's "environment -> origin" rename) is surfaced
  ALONGSIDE the now-genuinely-deployment-scoped ``ClusterRow.environment``
  (ephemeral/staging/production), on both the list and detail responses.
- ``cluster_url``/``reconciliation_stale`` are NOT stored columns in v2 (Seam D's
  DDL promotes ``last_reconciled_at`` to a real column but drops the
  ``provider_config['last_reconciled_at']`` grab-bag v1 read from) -- both are
  derived here exactly as v1's ``ClusterRecord.cluster_url``/
  ``._is_reconciliation_stale`` did (``reference-code/seedpod/seedpod/data/
  models.py:81-100``): ``cluster_url = f"https://{dns_hostname}"`` when a hostname
  is set (DR-0047 widens "a hostname" to include one the profile resolved, when the
  cluster has no DNS record -- ``core/cluster_access.py``), and "stale" iff a reconciliation HAS happened but was more than 1800s
  (30 minutes -- v1's own "3x the typical 10-minute reconciliation interval")
  before ``now`` (the injected ``Clock``, never a wall-clock call -- CLAUDE.md).
  Never-reconciled is NOT stale (v1: "no reconciliation data yet - not stale,
  just unknown").
- ``GET /api/clusters/{id}/audit`` rows expose ``actor`` (ui-contract worklist 12:
  v2's ``cluster_state_audits`` has no ``trigger``/``initiated_by`` columns at all
  -- coherence-review Conflict 11 -- so there is nothing to DTO-map away; ``actor``
  is passed straight through).
- ``error_message``/``services`` -> ``failure_reason``/``resolved_images`` on the
  cluster-scoped deployments list, matching the top-level ``GET /api/deployments``
  router's identical rename.
- ``DELETE ...?force`` composes TWO independent guards, both enforced inside
  ``ClusterService.destroy`` (not re-implemented here): the machine's
  discovered-origin gate (``core/machine.py``'s ``transition()``, mapped from the
  resulting ``InvalidTransition`` to 409) and DR-0018's production-destroy gate
  (a managed ``environment == 'production'`` cluster without ``force=true``
  raises ``PermanentError(INVALID_INPUT)``, mapped via ``_http_error_for_
  provider_error`` to 400). A single ``force=true`` satisfies both.
- ``DELETE ...?snapshot_before_destroy`` (DR-0020): the real fail-open
  pre-destroy snapshot is api-features' component (the ``SnapshotService``
  collaborator it injects into ``ClusterService``) -- no snapshot capability
  exists anywhere in this tree yet (the ``snapshots`` DDL + read-only repository
  are the only committed snapshot surface -- ``seedpod/data/repositories.py``'s
  own module docstring). Because the SPA never reads the destroy response body
  (ui-contract row 34), silently accepting the flag and skipping the snapshot is
  indistinguishable from silent data loss -- so THIS component's
  ``ClusterService.destroy`` raises ``PermanentError(UNSUPPORTED)`` for
  ``snapshot_before_destroy=true``, which this router maps to ``501 Not
  Implemented`` -- never a silent ``{"snapshot": "skipped"}`` no-op. api-features
  replaces that branch with the real fail-open snapshot-then-destroy call.
- Permission scopes are the v2 catalog's actual granted set (``seedpod/api/
  permissions.py``'s ``AVAILABLE_PERMISSIONS`` -- there is no ``clusters:destroy``/
  ``clusters:modify``/``clusters:admin``/``clusters:logs`` scope in v2, v1's
  names): reads use ``clusters:read``, destroy uses ``clusters:delete``, extend
  uses the dedicated ``clusters:extend``, and rehabilitate -- a state UPDATE, not
  a destroy/extend -- uses ``clusters:update``.
- ``GET /api/clusters/{id}/kubeconfig`` (DR-0053, new in v2) uses ``kubeconfig:read``,
  a category of its own: a kubeconfig is admin access to the cluster, so no
  ``clusters:*`` key gets it without asking.
- DR-0054: every route here checks the key's environment against the cluster's
  (``_cluster_in_scope``), and ``GET /api/clusters`` lists only the clusters the
  key's environment admits.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from starlette.responses import StreamingResponse

from seedpod.api.auth import require_permission
from seedpod.api.costing import Costing, cluster_costings, cluster_fields
from seedpod.api.deps import get_app
from seedpod.app.services.cluster_service import ClusterNotFound, ClusterNotRehabilitatable
from seedpod.core.cluster_access import access_hostname
from seedpod.core.environment_scope import check_environment, environment_admits
from seedpod.core.errors import ErrorCode, ProviderError
from seedpod.core.machine import InvalidTransition
from seedpod.core.records import ClusterState
from seedpod.data.repositories import (
    ApiKeyRow,
    ClusterRow,
    ClusterStateAuditRow,
    DeploymentAuditRepository,
    DeploymentRow,
)
from seedpod.providers.contract import PodDetailsResult
from seedpod.providers.kube_types import EventInfo, PodDetails, PodInfo
from seedpod.runtime.log_follow import FollowsClosed, LogFollow, TooManyFollows

__all__ = ["router"]

router = APIRouter(tags=["clusters"])

# v1's threshold, salvaged verbatim (reference-code/seedpod/seedpod/data/models.py:98
# "Stale if older than 30 minutes (3x typical 10-min reconciliation interval)").
_STALE_THRESHOLD_SECONDS = 1800
# DR-0050: five of the health monitor's 60 second ticks. Long enough that one slow
# probe or a restart of seedpod does not raise it, short enough to be worth reading.
_HEALTH_STALE_THRESHOLD_SECONDS = 300


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------


class ExtendTtlRequest(BaseModel):
    ttl_hours: float = Field(..., gt=0)


# ---------------------------------------------------------------------------
# Error mapping -- ProviderError (the one taxonomy home, CLAUDE.md) + the
# machine-layer sibling a Dispatcher.apply() call reachable from this module
# (destroy/rehabilitate) can raise.
# ---------------------------------------------------------------------------


def _http_error_for_provider_error(exc: ProviderError) -> HTTPException:
    if exc.code == ErrorCode.NOT_FOUND:
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    if exc.code in (ErrorCode.AUTH, ErrorCode.ENDPOINT_UNREACHABLE, ErrorCode.API_TIMEOUT, ErrorCode.DAEMON_UNREACHABLE):
        # "cannot determine state" (crown jewel #1) -- never conflated with an
        # ordinary 4xx caller error; surfaced as a gateway failure.
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    if exc.code == ErrorCode.UNSUPPORTED:
        # DR-0020: ClusterService.destroy's snapshot_before_destroy=true interim
        # guard -- the capability genuinely isn't wired yet in this component.
        return HTTPException(status_code=status.HTTP_501_NOT_IMPLEMENTED, detail=str(exc))
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


async def _provider_read(coro: Any) -> Any:
    """Every provider-plane read (pods/pod details/logs/events) funnels its error
    mapping through here: ``ClusterService``'s own ``_kubeconfig_for`` raises
    ``ClusterNotFound``/``ClusterHasNoKubeconfig`` (a plain ``LookupError``
    subclass and a ``PermanentError`` respectively -- both must map to 404), and
    a live kubectl failure raises some other ``ProviderError``."""
    try:
        return await coro
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ProviderError as exc:
        raise _http_error_for_provider_error(exc) from exc


async def _cluster_in_scope(app: Any, api_key: ApiKeyRow, cluster_id: str) -> ClusterRow:
    """DR-0054: every per-cluster route looks the cluster up here first. 404 if it is
    not there, 403 (``EnvironmentNotAdmitted``) if the key's environment does not
    admit the cluster's. The route then passes ``row.id`` on, so the cluster it acts
    on is the one that was checked, even when the caller gave a slug."""
    try:
        row = await app.services.clusters.get(cluster_id)
    except ClusterNotFound as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    check_environment(api_key.environment, row.environment, subject=f"cluster {row.id}")
    return row


# ---------------------------------------------------------------------------
# Serializers
# ---------------------------------------------------------------------------


async def _resolved_hostnames(app: Any, rows: Sequence[ClusterRow]) -> dict[str, str]:
    """DR-0047: the profile-resolved hostname for each cluster that has no DNS record
    of its own. One short uow, DB only (DR-0008). No query when every row has a
    ``dns_hostname``."""
    cluster_ids = [row.id for row in rows if not row.dns_hostname]
    if not cluster_ids:
        return {}
    async with app.uow() as tx:
        return DeploymentAuditRepository(app.crypto).latest_cluster_hostnames(tx, cluster_ids)


def _reconciliation_stale(row: ClusterRow, *, now) -> bool:
    if row.last_reconciled_at is None:
        return False  # no reconciliation data yet -- not stale, just unknown (v1 parity)
    return (now - row.last_reconciled_at).total_seconds() > _STALE_THRESHOLD_SECONDS


def _health_stale(row: ClusterRow, *, now) -> bool:
    """DR-0050: an ACTIVE cluster whose last healthy probe is older than
    ``_HEALTH_STALE_THRESHOLD_SECONDS``. The health monitor skips a tick when it cannot
    determine health and says so only in the log; this is how the API says it.

    Derived on read, like ``_reconciliation_stale``, and with the same rule for a
    cluster never confirmed: not stale, just unknown -- ``last_healthy_at`` is null and
    the SPA says "never". Only ACTIVE is ever stale, because the monitor probes nothing
    else: for any other state the timestamp is history, not a missed appointment."""
    if row.status != ClusterState.ACTIVE.value or row.last_healthy_at is None:
        return False
    return (now - row.last_healthy_at).total_seconds() > _HEALTH_STALE_THRESHOLD_SECONDS


async def _costings(app: Any, rows: Sequence[ClusterRow]) -> dict[str, Costing]:
    """DR-0075. One short uow, DB only, and one query per table however many rows."""
    async with app.uow() as tx:
        return cluster_costings(app, tx, rows)


def _serialize_cluster(
    row: ClusterRow, *, now, costing: Costing, resolved_hostname: str | None = None
) -> dict[str, Any]:
    # DR-0047: `hostname` is how to reach the cluster; `dns_hostname` stays "the DNS
    # record seedpod owns". `cluster_url` follows `hostname`, so it is also set for a
    # cluster whose name comes from the profile and not from a DNS record.
    access = access_hostname(dns_hostname=row.dns_hostname, resolved_hostname=resolved_hostname)
    return {
        "id": row.id,
        "slug": row.slug,
        "name": row.name,
        "origin": row.origin.value,
        "environment": row.environment,
        "repository": row.repository,
        "branch": row.branch,
        "status": row.status,
        "provider": row.provider,
        "provider_config": dict(row.provider_config),
        "node_count": row.node_count,
        "public_ip": row.public_ip,
        "dns_hostname": row.dns_hostname,
        "hostname": access.hostname if access else None,
        "hostname_source": access.source if access else None,
        "cluster_url": f"https://{access.hostname}" if access else None,
        **cluster_fields(row, costing, now),
        "failure_reason": row.failure_reason,
        "last_reconciled_at": row.last_reconciled_at.isoformat() if row.last_reconciled_at else None,
        "reconciliation_stale": _reconciliation_stale(row, now=now),
        "last_healthy_at": row.last_healthy_at.isoformat() if row.last_healthy_at else None,
        "health_stale": _health_stale(row, now=now),
        "created_at": row.created_at.isoformat(),
        "updated_at": row.updated_at.isoformat(),
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
    }


def _serialize_audit(row: ClusterStateAuditRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "from_state": row.from_state,
        "to_state": row.to_state,
        "event": row.event,
        "actor": row.actor,
        "reason": row.reason,
        "timestamp": row.created_at.isoformat(),
    }


def _serialize_cluster_deployment(row: DeploymentRow) -> dict[str, Any]:
    return {
        "deployment_id": row.id,
        "cluster_id": row.cluster_id,
        "environment": row.environment,
        "status": row.status,
        "manifest_version": row.manifest_version,
        "resolved_images": dict(row.resolved_images),
        "superseded_by": row.superseded_by,
        "deployed_by": row.deployed_by,
        "failure_reason": row.failure_reason,
        "deployed_at": row.created_at.isoformat(),
    }


def _serialize_pod(pod: PodInfo) -> dict[str, Any]:
    return {
        "name": pod.name,
        "namespace": pod.namespace,
        "status": pod.status,
        "ready": pod.ready,
        "restarts": pod.restarts,
        "age": pod.age,
        "created": pod.created,
        "node": pod.node,
        "ip": pod.ip,
        "image": pod.image,
        "requests": pod.requests.as_dict() if pod.requests else None,
        "limits": pod.limits.as_dict() if pod.limits else None,
    }


def _serialize_pod_details(pod: PodDetails) -> dict[str, Any]:
    return {
        "name": pod.name,
        "namespace": pod.namespace,
        "status": pod.status,
        "age": pod.age,
        "created": pod.created,
        "node": pod.node,
        "ip": pod.ip,
        "hostIP": pod.host_ip,
        "labels": pod.labels,
        "annotations": pod.annotations,
        "conditions": pod.conditions,
        "initContainers": pod.init_containers,
        "containers": pod.containers,
        "volumes": pod.volumes,
        "requests": pod.requests.as_dict() if pod.requests else None,
        "limits": pod.limits.as_dict() if pod.limits else None,
    }


def _serialize_event(event: EventInfo) -> dict[str, Any]:
    return {
        "namespace": event.namespace,
        "name": event.name,
        "type": event.type,
        "reason": event.reason,
        "message": event.message,
        "involved_object_kind": event.involved_object_kind,
        "involved_object_name": event.involved_object_name,
        "count": event.count,
        "first_timestamp": event.first_timestamp,
        "last_timestamp": event.last_timestamp,
        "source_component": event.source_component,
    }


# ---------------------------------------------------------------------------
# CRUD + lifecycle
# ---------------------------------------------------------------------------


@router.get("/clusters")
async def list_clusters(
    request: Request,
    show_destroyed: bool = False,
    status: str | None = None,  # noqa: A002 -- ui-contract's `?status=active`, not the fastapi module
    api_key=Depends(require_permission("clusters:read")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    rows = await app.services.clusters.list(show_destroyed=show_destroyed, status=status)
    rows = [r for r in rows if environment_admits(api_key.environment, r.environment)]  # DR-0054
    resolved = await _resolved_hostnames(app, rows)
    costings = await _costings(app, rows)
    now = app.clock.now()
    return {
        "clusters": [
            _serialize_cluster(r, now=now, costing=costings[r.id], resolved_hostname=resolved.get(r.id)) for r in rows
        ]
    }


@router.get("/clusters/{cluster_id}")
async def get_cluster(
    cluster_id: str, request: Request, api_key=Depends(require_permission("clusters:read"))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    row = await _cluster_in_scope(app, api_key, cluster_id)
    resolved = await _resolved_hostnames(app, [row])
    costings = await _costings(app, [row])
    return _serialize_cluster(row, now=app.clock.now(), costing=costings[row.id], resolved_hostname=resolved.get(row.id))


@router.delete("/clusters/{cluster_id}")
async def destroy_cluster(
    cluster_id: str,
    request: Request,
    force: bool = False,
    snapshot_before_destroy: bool = False,
    api_key=Depends(require_permission("clusters:delete")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    try:
        row = await app.services.clusters.destroy(
            cluster_id,
            actor=f"api:{api_key.username}",
            force=force,
            snapshot_before_destroy=snapshot_before_destroy,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except InvalidTransition as exc:
        # e.g. a discovered-origin cluster destroyed without force=true -- module
        # docstring: the machine's own guard, threaded through unmodified.
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ProviderError as exc:
        # DR-0018: a managed production cluster destroyed without force=true --
        # ClusterService.destroy's own PermanentError(INVALID_INPUT) -> 400.
        # DR-0020: snapshot_before_destroy=true with no snapshot capability --
        # PermanentError(UNSUPPORTED) -> 501.
        raise _http_error_for_provider_error(exc) from exc
    return {
        "cluster_id": row.id,
        "status": row.status,
        "message": "cluster destruction initiated",
    }


@router.post("/clusters/{cluster_id}/extend")
async def extend_cluster(
    cluster_id: str,
    body: ExtendTtlRequest,
    request: Request,
    api_key=Depends(require_permission("clusters:extend")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    try:
        row = await app.services.clusters.extend(cluster_id, ttl_hours=body.ttl_hours, actor=f"api:{api_key.username}")
    except ClusterNotFound as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ProviderError as exc:
        raise _http_error_for_provider_error(exc) from exc
    return {
        "cluster_id": row.id,
        "status": row.status,
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
    }


@router.post("/clusters/{cluster_id}/rehabilitate")
async def rehabilitate_cluster(
    cluster_id: str, request: Request, api_key=Depends(require_permission("clusters:update"))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    try:
        row = await app.services.clusters.rehabilitate(cluster_id, actor=f"api:{api_key.username}")
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (InvalidTransition, ClusterNotRehabilitatable) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ProviderError as exc:
        # DR-0049: the reachability check a FAILED cluster must pass first. "Cannot
        # reach it" is a 502 here as on every provider-plane read -- seedpod could not
        # determine the cluster's state, and it has left the record as it was.
        raise _http_error_for_provider_error(exc) from exc
    return {"cluster_id": row.id, "status": row.status}


@router.get("/clusters/{cluster_id}/kubeconfig")
async def get_kubeconfig(
    cluster_id: str, request: Request, api_key=Depends(require_permission("kubeconfig:read"))  # noqa: B008
) -> dict[str, Any]:
    """DR-0053. ``kubeconfig:read`` only: ``clusters:read`` does not admit it, and
    neither does ``clusters:*``. The key's environment must also admit the
    cluster's (``_cluster_in_scope``): a key scoped to ``staging`` gets 403 for a
    ``production`` cluster. JSON, like ``GET /api/secrets/.../reveal``; the file
    itself is ``.kubeconfig``."""
    app = get_app(request)
    row = await _cluster_in_scope(app, api_key, cluster_id)
    try:
        kubeconfig = app.services.clusters.kubeconfig(row, actor=f"api:{api_key.username}")
    except ProviderError as exc:
        # ClusterHasNoKubeconfig (NOT_FOUND) -> 404: still provisioning, or failed first.
        raise _http_error_for_provider_error(exc) from exc
    return {"cluster_id": row.id, "slug": row.slug, "status": row.status, "kubeconfig": kubeconfig}


# ---------------------------------------------------------------------------
# Provider-plane reads -- OUTSIDE any uow (DR-0008; ClusterService's own job)
# ---------------------------------------------------------------------------


@router.get("/clusters/{cluster_id}/pods")
async def list_pods(
    cluster_id: str,
    request: Request,
    namespace: str | None = None,
    api_key=Depends(require_permission("clusters:read")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    pods = await _provider_read(app.services.clusters.pods(cluster_id, namespace=namespace))
    return {"pods": [_serialize_pod(p) for p in pods]}


@router.get("/clusters/{cluster_id}/pods/{namespace}/{pod_name}")
async def get_pod(
    cluster_id: str,
    namespace: str,
    pod_name: str,
    request: Request,
    api_key=Depends(require_permission("clusters:read")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    result: PodDetailsResult = await _provider_read(
        app.services.clusters.pod_details(cluster_id, namespace, pod_name)
    )
    if not result.found:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"pod {pod_name!r} not found in namespace {namespace!r}",
        )
    assert result.details is not None
    return {"pod": _serialize_pod_details(result.details)}


@router.get("/clusters/{cluster_id}/pods/{namespace}/{pod_name}/logs")
async def get_pod_logs(
    cluster_id: str,
    namespace: str,
    pod_name: str,
    request: Request,
    container: str | None = None,
    tail_lines: int = 100,
    previous: bool = False,
    api_key=Depends(require_permission("clusters:read")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    logs = await _provider_read(
        app.services.clusters.pod_logs(
            cluster_id, namespace, pod_name, container=container, tail_lines=tail_lines, previous=previous
        )
    )
    return {"logs": logs}


# A tail from a URL, held to what a follow can take.
_MAX_FOLLOW_TAIL = 5000
_FOLLOW_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}  # no buffering on the way


def _frame(kind: str, **data: Any) -> str:
    return f"data: {json.dumps({'type': kind, **data})}\n\n"


async def _follow_frames(follow: LogFollow, still_valid: Callable[[], Awaitable[bool]]) -> AsyncIterator[str]:
    """DR-0074. The key is checked before each frame, as for the event stream (DR-0072)."""
    while (batch := await follow.next()) is not None:
        if not await still_valid():
            return
        if batch.skipped:
            yield _frame("skipped", count=batch.skipped)
        if batch.lines:
            yield _frame("lines", lines=batch.lines)
        if batch.ended:
            yield _frame("ended", reason=batch.ended)
            return
        if not batch.lines and not batch.skipped:
            yield _frame("keepalive")


class _FollowResponse(StreamingResponse):
    """Stops its follow however the response ends, also when the body was never read."""

    def __init__(self, follow: LogFollow, body: AsyncIterator[str]) -> None:
        super().__init__(body, media_type="text/event-stream", headers=_FOLLOW_HEADERS)
        self._follow = follow

    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self._follow.stop()


@router.get("/clusters/{cluster_id}/pods/{namespace}/{pod_name}/logs/follow")
async def follow_pod_logs(
    cluster_id: str,
    namespace: str,
    pod_name: str,
    request: Request,
    container: str | None = None,
    tail_lines: int = 100,
    api_key=Depends(require_permission("clusters:read")),  # noqa: B008
) -> StreamingResponse:
    """DR-0074. An SSE body that is read with ``fetch``: the key stays in the header. What fails before
    the first byte is an HTTP error with its reason."""
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id

    async def still_valid() -> bool:
        return await app.services.api_keys.is_usable(api_key.id)

    try:
        follow = app.log_follows.open(api_key.id)
        try:
            events = await _provider_read(
                app.services.clusters.follow_pod_logs(
                    cluster_id,
                    namespace,
                    pod_name,
                    container=container,
                    tail_lines=min(max(tail_lines, 0), _MAX_FOLLOW_TAIL),
                    timeout_s=app.log_follows.time_limit_seconds,
                )
            )
            await _provider_read(follow.start(events, still_valid=still_valid))
        except BaseException:
            await follow.stop()
            raise
    except TooManyFollows as exc:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc)) from exc
    except FollowsClosed as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    return _FollowResponse(follow, _follow_frames(follow, still_valid))


@router.get("/clusters/{cluster_id}/events")
async def list_cluster_events(
    cluster_id: str,
    request: Request,
    namespace: str | None = None,
    limit: int = 200,
    api_key=Depends(require_permission("clusters:read")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    events = await _provider_read(app.services.clusters.events(cluster_id, namespace=namespace, limit=limit))
    return {"events": [_serialize_event(e) for e in events]}


# ---------------------------------------------------------------------------
# DB-only lists -- short uow, no provider IO (DR-0008)
# ---------------------------------------------------------------------------


@router.get("/clusters/{cluster_id}/deployments")
async def list_cluster_deployments(
    cluster_id: str, request: Request, api_key=Depends(require_permission("clusters:read"))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    async with app.uow() as tx:
        rows = app.repos.deployments.list_for_cluster(tx, cluster_id)
    return {"deployments": [_serialize_cluster_deployment(r) for r in rows]}


@router.get("/clusters/{cluster_id}/audit")
async def cluster_audit(
    cluster_id: str,
    request: Request,
    limit: int = 50,
    api_key=Depends(require_permission("clusters:read")),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    cluster_id = (await _cluster_in_scope(app, api_key, cluster_id)).id
    async with app.uow() as tx:
        rows = app.repos.cluster_state_audits.list_for_cluster(tx, cluster_id, limit=limit)
    return {"audit": [_serialize_audit(r) for r in rows]}
