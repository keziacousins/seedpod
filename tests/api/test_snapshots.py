"""``SnapshotService`` and ``/api/snapshots``: what a failure leaves behind, and what is refused (DR-0066).

The real app over ``httpx.ASGITransport`` and a real ``KubectlProvider``. Faults go in at the transport, as in
``test_features.py``: ``ScriptedTransport`` answers each ``kubectl exec`` as the test says and gives the rest to
the conformance fake.
"""

from __future__ import annotations

from collections.abc import Callable

import pytest
import yaml
from sqlalchemy import text

from seedpod.app.services.snapshot_service import (
    RestoreRefused,
    SnapshotCreationFailed,
    SnapshotInUse,
)
from seedpod.core.environment_scope import ALL_ENVIRONMENTS
from seedpod.core.errors import InfrastructureUnreachableError, PermanentError
from seedpod.data.repositories import WorkflowRunRow
from seedpod.providers.contract import SubprocessResult
from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from tests.api.test_features import _birth_active_snapshot_cluster as birth
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport

DUMP = SubprocessResult(returncode=0, stdout=b"PGDMP-body", stderr=b"")
OK = SubprocessResult(returncode=0, stdout=b"", stderr=b"")
FAILS = SubprocessResult(returncode=1, stdout=b"", stderr=b"pg_restore: error: broken")
TIMES_OUT = SubprocessResult(returncode=-1, stdout=b"", stderr=b"", timed_out=True)
NO_ANSWER = SubprocessResult(returncode=1, stdout=b"", stderr=b"Unable to connect to the server: connection refused")

POSTGRES = {"type": "postgres", "database": "appdb", "username": "postgres"}


class ScriptedTransport:
    """``on_exec(pod, command)`` and ``on_get()`` answer for the cluster. ``None`` leaves it to the fake."""

    def __init__(self, on_exec: Callable, on_get: Callable) -> None:
        self._inner = FakeKubectlTransport(FakeKubectlBackend(pods=_pods("web", "store")), frozenset())
        self._on_exec, self._on_get = on_exec, on_get
        self.commands: list[str] = []

    async def run(self, argv, **kwargs) -> SubprocessResult:
        answer = None
        if argv[1] == "exec":
            self.commands.append(argv[-1])
            pod = next(arg for arg in argv[2:] if not arg.startswith("-"))
            answer = self._on_exec(pod.split("-")[0], argv[-1])
            if hasattr(answer, "__await__"):
                answer = await answer
        elif argv[1] == "get":
            answer = self._on_get()
        return answer or await self._inner.run(argv, **kwargs)


def _pods(*services: str) -> dict:
    return {
        ("default", f"{name}-abc123"): {
            "metadata": {"name": f"{name}-abc123", "namespace": "default", "creationTimestamp": "2026-01-01T00:00:00Z"},
            "spec": {"containers": [{"name": name, "image": "x"}]},
            "status": {"phase": "Running", "containerStatuses": [{"name": name, "ready": True, "restartCount": 0}]},
        }
        for name in services
    }


def script(app, *, on_exec=lambda pod, command: DUMP, on_get=lambda: None) -> ScriptedTransport:
    transport = ScriptedTransport(on_exec, on_get)
    app.services.snapshots._kubectl = KubectlProvider(KubectlConfig(), transport)
    return transport


@pytest.fixture
async def app(make_app, tmp_path):
    return await make_app(snapshot_storage_path=tmp_path / "snapshots")


@pytest.fixture
def profile(app):
    """Writes a deployment profile whose services keep data as given, and removes it afterwards."""
    written = []

    def write(name: str, **persistence: dict) -> str:
        path = app.config.config_dir / "deployment-profiles" / f"{name}.yml"
        services = {
            service: {
                "repository": service, "external": True, "required": True, "image_override": f"{service}:1",
                "persistence": block,
            }
            for service, block in persistence.items()
        }
        path.write_text(yaml.safe_dump({
            "version": "1.0", "description": "test", "manifests_dir": "config/manifest-templates/snapshot-stack",
            "resolution_strategy": "branch_discovery_with_fallback", "provider": "fake",
            "environment_type": "ephemeral", "services": services,
        }, sort_keys=False))
        written.append(path)
        return name

    yield write
    for path in written:
        path.unlink()


async def snapshot_of(app, cluster_id: str, name: str = "snap"):
    return await app.services.snapshots.create(
        await app.services.clusters.get(cluster_id), name=name, description=None, created_by="test"
    )


async def set_status(app, cluster_id: str, status: str) -> None:
    async with app.uow() as tx:
        tx.execute(text("UPDATE clusters SET status = :s WHERE id = :id"), {"s": status, "id": cluster_id})


async def add_run(app, cluster_id: str, status: str = "running") -> str:
    now = app.clock.now()
    async with app.uow() as tx:
        app.repos.workflow_runs.insert(tx, WorkflowRunRow(
            id="run-1", workflow="deploy-waves", workflow_version=1, cluster_id=cluster_id, deployment_id=None,
            dedupe_key=None, args={}, status=status, cancel_requested=False, failed_step=None, error=None,
            undo_incomplete=None, initiated_by="test", created_at=now, started_at=now, finished_at=None,
        ))
    return "run-1"


def stored(app) -> list[str]:
    root = app.config.snapshot_storage_path
    return sorted(p.name for p in root.iterdir()) if root.exists() else []


# --- 1 and 2: which command a restore runs ------------------------------------------------------------------------


async def test_a_database_with_no_restore_command_is_refused_before_anything_is_written(app, profile, client, auth_headers):
    name = profile("no-command", web=POSTGRES, store={"type": "other", "dump_command": "dump-it"})
    cluster_id, _ = await birth(app, profile_name=name)
    transport = script(app)
    snapshot = await snapshot_of(app, cluster_id)
    transport.commands.clear()

    with pytest.raises(PermanentError, match="no restore command for: store"):
        await app.services.snapshots.restore(snapshot.id, cluster_id=cluster_id, actor="test")
    answer = await client.post(
        f"/api/snapshots/{snapshot.id}/restore", headers=auth_headers, json={"cluster_id": cluster_id}
    )
    assert answer.status_code == 400
    assert "store" in answer.json()["detail"]
    assert transport.commands == []

    # The others can still be restored by name.
    result = await app.services.snapshots.restore(
        snapshot.id, cluster_id=cluster_id, services=["web"], actor="test"
    )
    assert result.success and result.services_restored == ["web"]


async def test_the_targets_own_restore_command_is_used(app, profile):
    source = profile("source", web=POSTGRES, store={"type": "other", "dump_command": "dump-it"})
    target = profile(
        "target", web={**POSTGRES, "restore_command": "restore-web"},
        store={"type": "other", "restore_command": "restore-store"},
    )
    source_id, _ = await birth(app, profile_name=source)
    target_id, _ = await birth(app, profile_name=target, branch="other")
    transport = script(app)
    snapshot = await snapshot_of(app, source_id)
    transport.commands.clear()

    result = await app.services.snapshots.restore(snapshot.id, cluster_id=target_id, actor="test")

    assert result.success
    assert transport.commands == ["restore-web", "restore-store"]


# --- 3: what a restore into a cluster needs -----------------------------------------------------------------------


@pytest.mark.parametrize("status", ["provisioning", "destroying", "destroyed", "failed", "zombie"])
async def test_a_restore_needs_an_active_cluster(app, client, auth_headers, status):
    cluster_id, _ = await birth(app)
    transport = script(app)
    snapshot = await snapshot_of(app, cluster_id)
    transport.commands.clear()
    await set_status(app, cluster_id, status)

    answer = await client.post(
        f"/api/snapshots/{snapshot.id}/restore", headers=auth_headers, json={"cluster_id": cluster_id}
    )

    assert answer.status_code == 409
    assert status in answer.json()["detail"]
    assert transport.commands == []


async def test_a_restore_is_refused_while_a_run_is_active(app, client, auth_headers):
    cluster_id, _ = await birth(app)
    transport = script(app)
    snapshot = await snapshot_of(app, cluster_id)
    transport.commands.clear()
    run_id = await add_run(app, cluster_id)

    answer = await client.post(
        f"/api/snapshots/{snapshot.id}/restore", headers=auth_headers, json={"cluster_id": cluster_id}
    )
    assert answer.status_code == 409
    assert "deploy-waves" in answer.json()["detail"]
    assert transport.commands == []

    with pytest.raises(RestoreRefused):
        await app.services.snapshots.restore(snapshot.id, cluster_id=cluster_id, actor="test", run_id="another")

    # The run's own restore step is the run, so it is not in its own way.
    result = await app.services.snapshots.restore(snapshot.id, cluster_id=cluster_id, actor="test", run_id=run_id)
    assert result.success


# --- 4, 7 and 8: a create that fails ------------------------------------------------------------------------------


async def test_create_on_an_unreachable_cluster_is_503_and_leaves_nothing(app, client, auth_headers):
    cluster_id, _ = await birth(app)
    script(app, on_get=lambda: NO_ANSWER)

    answer = await client.post("/api/snapshots", headers=auth_headers, json={"cluster_id": cluster_id, "name": "s"})

    assert answer.status_code == 503
    assert cluster_id in answer.json()["detail"]
    assert stored(app) == []


@pytest.mark.parametrize("answer", [FAILS, TIMES_OUT, OK], ids=["fails", "times-out", "empty"])
async def test_a_create_that_fails_at_the_second_database_leaves_no_files_and_no_row(app, profile, answer):
    cluster_id, _ = await birth(app, profile_name=profile("two", web=POSTGRES, store=POSTGRES))
    script(app, on_exec=lambda pod, command: DUMP if pod == "web" else answer)

    with pytest.raises((PermanentError, InfrastructureUnreachableError)):
        await snapshot_of(app, cluster_id)

    assert stored(app) == []
    assert await app.services.snapshots.list(key_environment=ALL_ENVIRONMENTS) == []


async def test_a_create_whose_row_is_not_written_leaves_no_files(app):
    cluster_id, _ = await birth(app)
    script(app)

    class NoInsert(type(app.services.snapshots._snapshots)):
        def insert(self, session, row):
            raise RuntimeError("disk full")

    app.services.snapshots._snapshots = NoInsert()
    with pytest.raises(RuntimeError):
        await snapshot_of(app, cluster_id)
    assert stored(app) == []


async def test_an_empty_dump_is_a_failure_that_names_the_database(app):
    cluster_id, _ = await birth(app)
    script(app, on_exec=lambda pod, command: OK)

    with pytest.raises(SnapshotCreationFailed, match="'web'.*empty"):
        await snapshot_of(app, cluster_id)


# --- 5 and 6: a restore that fails --------------------------------------------------------------------------------


async def two_databases(app, profile):
    cluster_id, _ = await birth(app, profile_name=profile("two", web=POSTGRES, store=POSTGRES))
    script(app)
    snapshot = await snapshot_of(app, cluster_id)
    return cluster_id, snapshot.id


async def history(client, auth_headers, cluster_id):
    answer = await client.get(f"/api/snapshots/clusters/{cluster_id}/restore-history", headers=auth_headers)
    return answer.json()["restore_history"]


async def test_the_database_whose_command_fails_is_in_services_failed(app, profile):
    cluster_id, snapshot_id = await two_databases(app, profile)
    script(app, on_exec=lambda pod, command: OK if pod == "web" else FAILS)

    result = await app.services.snapshots.restore(snapshot_id, cluster_id=cluster_id, actor="test")

    assert result.success is False
    assert result.services_restored == ["web"]
    assert result.services_failed == ["store"]
    assert result.error


async def test_a_restore_that_times_out_is_in_the_history_as_unknown(app, profile, client, auth_headers):
    cluster_id, snapshot_id = await two_databases(app, profile)
    script(app, on_exec=lambda pod, command: OK if pod == "web" else TIMES_OUT)

    answer = await client.post(
        f"/api/snapshots/{snapshot_id}/restore", headers=auth_headers, json={"cluster_id": cluster_id}
    )

    assert answer.status_code == 503
    [row] = await history(client, auth_headers, cluster_id)
    assert row["status"] == "unknown"  # not "failed": nobody knows
    assert (row["services_completed"], row["services_total"]) == (1, 2)
    [run] = await app.services.snapshots.restore_history(cluster_id)
    assert run.args["services_failed"] == []
    assert run.error["kind"] == "unreachable"
    assert "store" in run.error["message"]


async def test_losing_the_cluster_after_one_database_is_in_the_history(app, profile, client, auth_headers):
    """The pods of the second database could not be read, but the first one's data was already replaced."""
    cluster_id, snapshot_id = await two_databases(app, profile)
    reads = iter([None, NO_ANSWER])
    script(app, on_exec=lambda pod, command: OK, on_get=lambda: next(reads))

    with pytest.raises(InfrastructureUnreachableError):
        await app.services.snapshots.restore(snapshot_id, cluster_id=cluster_id, actor="test")

    [row] = await history(client, auth_headers, cluster_id)
    assert (row["status"], row["services_completed"]) == ("unknown", 1)


# --- 9: what a delete leaves alone --------------------------------------------------------------------------------


async def deploy_from(app, snapshot_id: str) -> str:
    result = await app.services.deployments.deploy_direct(
        key_environment="all", profile_name="snapshot-stack", environment="ephemeral", repo="other", branch="b2",
        image="ghcr.io/x/web:main", commit="abc123", ttl_hours=None, actor="test",
        data_initialization={"restore_from_snapshot": snapshot_id},
    )
    assert result.status == "queued"
    return result.deployment_id


async def test_a_snapshot_that_a_deployment_waits_for_is_not_deleted(app, client, auth_headers):
    cluster_id, _ = await birth(app)
    script(app)
    snapshot, other = await snapshot_of(app, cluster_id), await snapshot_of(app, cluster_id, "other")
    deployment_id = await deploy_from(app, snapshot.id)

    answer = await client.delete(f"/api/snapshots/{snapshot.id}", headers=auth_headers)
    assert answer.status_code == 409
    assert deployment_id in answer.json()["detail"]
    assert snapshot.id in stored(app)
    unused = await client.delete(f"/api/snapshots/{other.id}", headers=auth_headers)
    assert unused.status_code == 204

    async with app.uow() as tx:
        tx.execute(text("UPDATE deployments SET status = 'failed' WHERE id = :id"), {"id": deployment_id})
    afterwards = await client.delete(f"/api/snapshots/{snapshot.id}", headers=auth_headers)
    assert afterwards.status_code == 204
    assert snapshot.id not in stored(app)


async def test_a_snapshot_is_not_deleted_while_it_is_restored(app):
    cluster_id, _ = await birth(app)
    script(app)
    snapshot = await snapshot_of(app, cluster_id)
    refused = []

    async def delete_during(_pod, _command):
        with pytest.raises(SnapshotInUse):
            await app.services.snapshots.delete(snapshot.id)
        refused.append(True)
        return OK

    script(app, on_exec=delete_during)
    result = await app.services.snapshots.restore(snapshot.id, cluster_id=cluster_id, actor="test")

    assert result.success and refused == [True]
    await app.services.snapshots.delete(snapshot.id)  # and afterwards it can be
    assert stored(app) == []
