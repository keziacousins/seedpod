"""``GET /api/workflows`` -- the DR-0003 replacement for v1's retired ``GET
/api/jobs`` (ui-contract §4: "Entire surface is GONE -> rebuild on
``/api/workflows``"). Read-only: ``workflow_runs`` rows, newest first
(``WorkflowRunRepository.list_all``).

Field set is exactly ui-contract obligation 7 / DR-0003's inventory: ``id, workflow,
cluster_id, instance_id, deployment_id, status, failed_step, error, undo_incomplete, created_at,
started_at, finished_at`` -- a clean DTO (DR-0002: "we own the UI, so the SPA adapts
to the clean v2 contract"), not the full ``WorkflowRunRow`` (which also carries
``workflow_version``/``dedupe_key``/``args``/``cancel_requested``/``initiated_by``,
none of which ui-contract's column map for the Workflows-page rewrite names).

``GET /api/workflows/{run_id}`` (DR-0070) is one run with its steps. The steps come from
``engine/run_steps.py``, which sends the value of an input or output field only if the verb lists it."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status

from seedpod.api.auth import require_permission
from seedpod.api.deps import get_app
from seedpod.core.environment_scope import ALL_ENVIRONMENTS, environment_admits
from seedpod.data.repositories import WorkflowRunRow
from seedpod.engine.run_steps import definition_matches, run_steps

__all__ = ["router"]

router = APIRouter(tags=["workflows"])


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _serialize(row: WorkflowRunRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "workflow": row.workflow,
        "cluster_id": row.cluster_id,
        "instance_id": row.instance_id,
        "deployment_id": row.deployment_id,
        "status": row.status,
        "failed_step": row.failed_step,
        "error": row.error,
        "undo_incomplete": row.undo_incomplete,
        "created_at": _iso(row.created_at),
        "started_at": _iso(row.started_at),
        "finished_at": _iso(row.finished_at),
    }


@router.get("/workflows")
async def list_workflows(
    request: Request, api_key=Depends(require_permission("workflows:read"))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    async with app.uow() as t:
        rows = app.repos.workflow_runs.list_all(t)
        if api_key.environment != ALL_ENVIRONMENTS:
            # DR-0054: a run has the environment of its cluster or its instance (DR-0055).
            environments = {c.id: c.environment for c in app.repos.clusters.list_all(t)}
            environments |= {i.id: i.environment for i in app.repos.instances.list_all(t)}
            rows = [
                r for r in rows
                if environment_admits(api_key.environment, environments.get(r.cluster_id or r.instance_id, ""))
            ]
    return {"workflows": [_serialize(r) for r in rows]}


@router.get("/workflows/{run_id}")
async def get_workflow(
    run_id: str, request: Request, api_key=Depends(require_permission("workflows:read"))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    async with app.uow() as t:
        run = app.repos.workflow_runs.get(t, run_id)
        if run is not None and api_key.environment != ALL_ENVIRONMENTS:
            # As in `list_workflows`. A run the key may not see looks the same as one that is not there.
            owner = (
                app.repos.clusters.get(t, run.cluster_id)
                if run.cluster_id is not None
                else app.repos.instances.get(t, run.instance_id)
            )
            if not environment_admits(api_key.environment, owner.environment if owner is not None else ""):
                run = None
        if run is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"workflow run {run_id!r} not found")
        rows = app.workflow_steps.list_for_run(t, run_id)
    definition = app.workflows.get(run.workflow)
    return {
        **_serialize(run),
        "initiated_by": run.initiated_by,
        "cancel_requested": run.cancel_requested,
        "workflow_version": run.workflow_version,
        "definition_matches": definition_matches(definition, run),
        "steps": run_steps(definition, run, rows, app.verbs),
    }
