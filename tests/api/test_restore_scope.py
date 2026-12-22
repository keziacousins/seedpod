"""DR-0068: every way to start a restore obeys DR-0054 rule 6, not only the
direct one.

A key must admit the target cluster's environment and the environment that the
snapshot came from. The other two ways to start a restore are a preset deploy and
a redeploy. The deploy keys here are scoped to ``ephemeral``, the environment of
the preset. ``snap-staging`` came from a staging cluster and is the newest
snapshot, so "latest" picks it unless the key's environment is applied.

Real ``build_app()`` over ``httpx.ASGITransport``, no Mock/patch (CLAUDE.md).
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from pydantic import SecretStr
from sqlalchemy import text

from seedpod.app.services.snapshot_service import RestoreResult
from seedpod.data.repositories import DeploymentAuditRepository, SnapshotRepository, SnapshotRow
from seedpod.engine.steps.deploy import DeployLoadAudit, DeployLoadAuditParams
from seedpod.engine.steps.deploy_restore import DeployRestoreSnapshot, RestoreSnapshotParams
from tests.api.test_clusters import _birth_cluster, _promote_to_active
from tests.api.test_environment_scope import _count, _key
from tests.engine.fakes import make_step_context

_CHOSEN_STAGING = {"restore_from_snapshot": "snap-staging"}
_CHOSEN_EPHEMERAL = {"restore_from_snapshot": "snap-ephemeral"}
_LATEST = {"restore_from_latest": {}}


@pytest.fixture
async def preset_id(app, client):
    """Two source clusters with a snapshot each, and an ``ephemeral`` preset."""
    now = app.clock.now()
    for cluster_id, environment, age in (("c-eph", "ephemeral", 2), ("c-stg", "staging", 1)):
        await _birth_cluster(app, cluster_id, slug=f"{cluster_id}-slug", environment=environment)
        async with app.uow() as tx:
            SnapshotRepository().insert(tx, SnapshotRow(
                id=f"snap-{environment}", name=environment, description=None, source_cluster_id=cluster_id,
                source_cluster_slug=f"{cluster_id}-slug", branch="main", deployment_profile="snapshot-stack",
                services=[{"service_name": "web"}], storage_path=f"/nonexistent/{environment}",
                total_size_bytes=1, is_auto=False, created_by="api:test", created_at=now - timedelta(hours=age),
            ))
    created = await client.post(
        "/api/presets", headers=await _key(app, environment="all"),
        json={"name": "p", "profile_name": "snapshot-stack", "default_branch": "main"},
    )
    assert created.status_code == 201, created.text
    assert created.json()["environment"] == "ephemeral"
    return created.json()["id"]


async def _deploy(client, headers, preset_id, data_initialization):
    return await client.post(
        f"/api/presets/{preset_id}/deploy", headers=headers, json={"data_initialization": data_initialization}
    )


class _RecordingSnapshots:
    """The real service for every read. ``restore`` only records the id, because a
    real one needs a dump on disk and a pod."""

    def __init__(self, real) -> None:
        self._real = real
        self.restored: list[str] = []

    def __getattr__(self, name):
        return getattr(self._real, name)

    async def restore(self, snapshot_id, **_kwargs):
        self.restored.append(snapshot_id)
        return RestoreResult(success=True, services_restored=["web"], services_failed=[], error=None)


async def _restored_by(app, deployment_id: str) -> list[str]:
    """What the deployment's run restores: its stored audit, through the two real
    steps that read it."""
    load_audit = DeployLoadAudit(
        uow=app.uow, clusters=app.repos.clusters, deployments=app.repos.deployments,
        deployment_audits=DeploymentAuditRepository(app.crypto),
        manifest_resolver=app.services.deployments._manifest_resolver, config_dir=app.config.config_dir,
    )
    cluster_id = (await app.services.deployments.get(deployment_id)).cluster_id
    ctx = make_step_context(cluster_id=cluster_id)
    audit = await load_audit.execute(DeployLoadAuditParams(deployment_id=deployment_id), ctx)
    snapshots = _RecordingSnapshots(app.services.snapshots)
    await DeployRestoreSnapshot(snapshots=snapshots, clock=app.clock).execute(
        RestoreSnapshotParams(kubeconfig=SecretStr("k"), spec=audit.data_initialization), ctx
    )
    return snapshots.restored


def _refused_snapshot(response) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["detail"] == (
        "key is scoped to environment 'ephemeral'; snapshot snap-staging is in 'staging'"
    )


# ---------------------------------------------------------------------------
# Preset deploy
# ---------------------------------------------------------------------------


async def test_preset_deploy_refuses_a_chosen_snapshot_outside_the_key_environment(app, client, preset_id):
    """The same answer as the direct restore, and nothing is created."""
    headers = await _key(app, environment="ephemeral")
    direct = await client.post("/api/snapshots/snap-staging/restore", headers=headers, json={"cluster_id": "c-eph"})
    _refused_snapshot(direct)
    clusters_before = await _count(app, "clusters")

    refused = await _deploy(client, headers, preset_id, _CHOSEN_STAGING)

    _refused_snapshot(refused)
    assert refused.json() == direct.json()
    assert await _count(app, "clusters") == clusters_before
    assert await _count(app, "deployments") == 0
    assert await _count(app, "deployment_audits") == 0
    assert (await app.services.presets.get(preset_id)).use_count == 0


@pytest.mark.parametrize(
    ("environment", "restore", "expected"),
    [
        ("ephemeral", _CHOSEN_EPHEMERAL, "snap-ephemeral"),
        ("ephemeral", _LATEST, "snap-ephemeral"),  # not the newest: that one is staging's
        ("all", _CHOSEN_STAGING, "snap-staging"),
        ("all", _LATEST, "snap-staging"),
    ],
)
async def test_preset_deploy_restores_what_the_key_admits(app, client, preset_id, environment, restore, expected):
    deployed = await _deploy(client, await _key(app, environment=environment), preset_id, restore)
    assert deployed.status_code == 200, deployed.text
    assert deployed.json()["status"] == "queued"
    assert await _restored_by(app, deployed.json()["deployment_id"]) == [expected]


async def test_latest_restores_nothing_when_the_key_admits_no_match(app, client, preset_id):
    async with app.uow() as tx:
        SnapshotRepository().delete(tx, "snap-ephemeral")
    deployed = await _deploy(client, await _key(app, environment="ephemeral"), preset_id, _LATEST)
    assert await _restored_by(app, deployed.json()["deployment_id"]) == []


async def test_a_request_cannot_set_its_own_scope(app, client, preset_id):
    """The scope comes from the key. A field of the same name in the body is ignored."""
    deployed = await _deploy(
        client, await _key(app, environment="ephemeral"), preset_id, {**_LATEST, "key_environment": "all"}
    )
    assert deployed.status_code == 200, deployed.text
    assert await _restored_by(app, deployed.json()["deployment_id"]) == ["snap-ephemeral"]


async def test_latest_in_an_audit_from_before_dr_0068_stays_in_the_target_environment(app, client, preset_id):
    """No key environment was stored, so the run uses the target cluster's own."""
    deployed = await _deploy(client, await _key(app, environment="all"), preset_id, _LATEST)
    async with app.uow() as tx:
        tx.execute(text(
            "UPDATE deployment_audits SET resolved_config = "
            "json_remove(resolved_config, '$.data_initialization.key_environment')"
        ))
    assert await _restored_by(app, deployed.json()["deployment_id"]) == ["snap-ephemeral"]


async def test_a_scoped_key_gets_404_for_a_snapshot_that_is_not_there(app, client, preset_id):
    """Its environment cannot be checked, so the deploy does not start."""
    response = await _deploy(
        client, await _key(app, environment="ephemeral"), preset_id, {"restore_from_snapshot": "gone"}
    )
    assert response.status_code == 404
    assert await _count(app, "deployments") == 0


# ---------------------------------------------------------------------------
# Redeploy -- copies the original deployment's restore request
# ---------------------------------------------------------------------------


async def test_redeploy_refuses_a_chosen_snapshot_outside_the_key_environment(app, client, preset_id):
    """An ``'all'`` key made the original. The key that redeploys is the one that counts."""
    original = await _deploy(client, await _key(app, environment="all"), preset_id, _CHOSEN_STAGING)
    path = f"/api/deployments/{original.json()['deployment_id']}/redeploy"

    _refused_snapshot(await client.post(path, headers=await _key(app, environment="ephemeral")))
    assert await _count(app, "deployments") == 1
    assert await _count(app, "deployment_audits") == 1

    again = await client.post(path, headers=await _key(app, environment="all"))
    assert again.status_code == 200, again.text
    assert await _restored_by(app, again.json()["deployment_id"]) == ["snap-staging"]


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [("all", "ephemeral", "snap-ephemeral"), ("ephemeral", "all", "snap-staging")],
)
async def test_redeploy_latest_uses_the_redeploying_key(app, client, preset_id, first, second, expected):
    original = await _deploy(client, await _key(app, environment=first), preset_id, _LATEST)
    again = await client.post(
        f"/api/deployments/{original.json()['deployment_id']}/redeploy",
        headers=await _key(app, environment=second),
    )
    assert again.status_code == 200, again.text
    assert await _restored_by(app, again.json()["deployment_id"]) == [expected]


# ---------------------------------------------------------------------------
# Retrigger -- runs the rules again, and carries no restore
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("environment", ["ephemeral", "all"])
@pytest.mark.parametrize("restore", [_CHOSEN_STAGING, _LATEST])
async def test_retrigger_carries_no_restore(app, client, environment, restore):
    original = await app.services.deployments.deploy_direct(
        key_environment="all", profile_name="infrastructure-only", environment="ephemeral",
        repo="exampleco-core", branch="feature/x", image="ghcr.io/x/core:abc", commit="abc",
        data_initialization=restore, actor="api:test",
    )
    await _promote_to_active(app, original.cluster_id)  # so the retrigger uses the same cluster
    again = await client.post(
        f"/api/deployments/{original.deployment_id}/retrigger", headers=await _key(app, environment=environment)
    )
    assert again.status_code == 200, again.text
    row = await app.services.deployments.get(again.json()["new_deployment_id"])
    async with app.uow() as tx:
        audit = DeploymentAuditRepository(app.crypto).get(tx, row.spec_ref)
    assert "data_initialization" not in audit.resolved_config


# ---------------------------------------------------------------------------
# The permission
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("restore", [_CHOSEN_EPHEMERAL, _LATEST])
async def test_a_restore_needs_the_restore_permission_on_every_path(app, client, preset_id, restore):
    deploy_only = await _key(app, environment="all", permissions=["deployments:*"])
    both = await _key(app, environment="all", permissions=["deployments:create", "snapshots:create"])

    refused = await _deploy(client, deploy_only, preset_id, restore)
    assert refused.status_code == 403
    assert refused.json()["detail"] == "Insufficient permissions for operation: snapshots:create"
    assert await _count(app, "deployments") == 0

    original = await _deploy(client, both, preset_id, restore)
    assert original.status_code == 200, original.text
    path = f"/api/deployments/{original.json()['deployment_id']}/redeploy"
    assert (await client.post(path, headers=deploy_only)).status_code == 403
    assert await _count(app, "deployments") == 1
    assert (await client.post(path, headers=both)).status_code == 200


async def test_a_deploy_without_a_restore_needs_no_restore_permission(app, client, preset_id):
    headers = await _key(app, environment="ephemeral", permissions=["deployments:create"])
    deployed = await client.post(f"/api/presets/{preset_id}/deploy", headers=headers, json={})
    assert deployed.status_code == 200, deployed.text
    again = await client.post(f"/api/deployments/{deployed.json()['deployment_id']}/redeploy", headers=headers)
    assert again.status_code == 200, again.text
