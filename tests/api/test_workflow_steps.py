"""``GET /api/workflows/{run_id}`` (DR-0070): one run with its steps.

The runs here are real: the shipped workflow files, through the app's own engine, dispatcher and
database, over a fake ``kubectl``, tart and sshd at the transport seam. So the rows that the endpoint
reads are the rows that the engine writes. No Mock/patch (CLAUDE.md).
"""

from __future__ import annotations

import asyncio
import base64
import json

import pytest
from sqlalchemy import text

from seedpod.core.events import InstanceCreateRequested
from seedpod.core.instance_template import InstanceSize, InstanceTemplate
from seedpod.data.repositories import (
    DeploymentAuditRepository,
    DeploymentAuditRow,
    DeploymentRepository,
    DeploymentRow,
    WorkflowRunRow,
)
from seedpod.providers.contract import SubprocessResult
from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from seedpod.providers.ssh_k3s import SshK3sConfig
from seedpod.providers.tart import TartConfig, TartProvider
from tests.api.test_clusters import _birth_cluster, _promote_to_active
from tests.api.test_environment_scope import _key
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport
from tests.conformance.fake_sshd import FakeSshdBackend, FakeSshTransport
from tests.conformance.fake_tart import FakeTartBackend, FakeTartTransport
from tests.conformance.kubectl_harness import FAKE_KUBECONFIG
from tests.engine.fakes import InstantSleeper
from tests.engine.test_instance_tart_flow import _Ssh
from tests.runtime.conftest import NOW, make_instance_row, make_owner_key

# Made up, and easy to find in an answer.
IN_SECRET = "made-up-value-in-a-secret"  # pragma: allowlist secret
IN_ENV = "made-up-value-in-an-env-var"  # pragma: allowlist secret
IN_KUBECONFIG = "made-up-value-in-a-kubeconfig"  # pragma: allowlist secret
IN_PAYLOAD = "made-up-value-in-a-boot-payload"  # pragma: allowlist secret
RUN = "00000000-0000-4000-8000-000000000001"  # the engine needs a UUID
SSH_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA made-up-requester@host"

MANIFESTS = f"""
apiVersion: v1
kind: Secret
metadata: {{name: db-login}}
data: {{password: {base64.b64encode(IN_SECRET.encode()).decode()}}}
stringData: {{password: {IN_SECRET}}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {{name: web, labels: {{app: web}}}}
spec:
  replicas: 1
  selector: {{matchLabels: {{app: web}}}}
  template:
    metadata: {{labels: {{app: web}}}}
    spec:
      containers:
      - name: web
        image: ghcr.io/exampleco/web:1
        env: [{{name: API_TOKEN, value: {IN_ENV}}}]
"""


async def _finish(app, run_id: str) -> None:
    app.engine._sleeper = InstantSleeper()  # noqa: SLF001 -- no real wait between polls
    await app.engine.start(run_id)
    handle = app.engine._runs.get(run_id)  # noqa: SLF001
    if handle is not None:
        await asyncio.wait_for(handle.task, 20)


async def _insert_run(app, run_id: str = RUN, **over) -> None:
    now = app.clock.now()
    async with app.uow() as tx:
        app.repos.workflow_runs.insert(tx, WorkflowRunRow(**{
            "id": run_id, "workflow": "deploy-waves", "workflow_version": 1, "cluster_id": "c1", "deployment_id": None,
            "dedupe_key": run_id, "args": {"cluster_id": "c1"}, "status": "pending", "cancel_requested": False,
            "failed_step": None, "error": None, "undo_incomplete": None, "initiated_by": "api:test",
            "created_at": now, "started_at": None, "finished_at": None, **over,
        }))


@pytest.fixture
async def cluster(app):
    """``c1``: active, in ``ephemeral``, with a kubeconfig that holds a recognisable token."""
    await _birth_cluster(app, "c1", slug="c1-slug", environment="ephemeral")
    await _promote_to_active(app, "c1")
    key_class = app.crypto.key_class_for_environment("ephemeral")
    kubeconfig = FAKE_KUBECONFIG.replace("fake-token", IN_KUBECONFIG)
    assert IN_KUBECONFIG in kubeconfig
    async with app.uow() as tx:
        tx.execute(
            text("UPDATE clusters SET encrypted_kubeconfig = :e, kubeconfig_key_class = :k WHERE id = 'c1'"),
            {"e": app.crypto.encrypt(kubeconfig, key_class), "k": key_class},
        )
    return "c1"


@pytest.fixture
async def deploy_run(app, cluster):
    """A pending ``deploy-waves`` run of a deployment with ``MANIFESTS``."""
    now = app.clock.now()
    async with app.uow() as tx:
        DeploymentAuditRepository(app.crypto).insert(tx, DeploymentAuditRow(
            id="audit-1", deployment_id=None, cluster_id=cluster, environment="ephemeral",
            triggering_repo="exampleco-core", triggering_branch="feature/x", triggering_image="ghcr.io/exampleco/web:1",
            commit_sha=None, deployment_profile_name="infrastructure-only", resolution_strategy="exact",
            registry_queries=[], resolved_images={"web": "ghcr.io/exampleco/web:1"},
            resolved_config={"rollout_timeout_seconds": 120}, resolved_manifests=MANIFESTS,
            resolved_secrets={"password": IN_SECRET}, key_class=app.crypto.key_class_for_environment("ephemeral"),
            template_files_used=[], created_at=now,
        ))
        DeploymentRepository().insert(tx, DeploymentRow(
            id="d1", cluster_id=cluster, environment="ephemeral", status="deploying", version=0,
            manifest_version="infrastructure-only", spec_ref="audit-1", resolved_images={}, superseded_by=None,
            deployed_by=None, failure_reason=None, created_at=now, updated_at=now,
        ))
    await _insert_run(app, deployment_id="d1", args={"deployment_id": "d1", "cluster_id": cluster})
    return RUN


def _use_kubectl(app, transport=None) -> FakeKubectlBackend:
    backend = FakeKubectlBackend()
    app.engine._step_services.providers["kubectl"] = KubectlProvider(  # noqa: SLF001
        KubectlConfig(), transport or FakeKubectlTransport(backend, frozenset())
    )
    return backend


async def _get(client, headers, run_id=RUN):
    response = await client.get(f"/api/workflows/{run_id}", headers=headers)
    assert response.status_code == 200, response.text
    return response


def _field(fields, name):
    (field,) = [f for f in fields if f["name"] == name]
    return field


# --- a deployment ----------------------------------------------------------------------------


async def test_a_deploy_run_before_and_after_its_waves_are_known(app, client, auth_headers, deploy_run):
    _use_kubectl(app)
    loop = ["prep", "apply", "restore", "restart", "ready"]
    before = (await _get(client, auth_headers)).json()
    assert before["definition_matches"] is True
    assert [s["path"] for s in before["steps"]] == [
        "audit", "kubecfg", "preflight", "plan", *(f"wave[*].{b}" for b in loop),
    ]
    assert {s["status"] for s in before["steps"]} == {"not_started"}

    await _finish(app, deploy_run)
    after = (await _get(client, auth_headers)).json()
    listed = (await client.get("/api/workflows", headers=auth_headers)).json()["workflows"]
    assert after["status"] == "succeeded", after["error"]
    assert [s["path"] for s in after["steps"]] == [
        "audit", "kubecfg", "preflight", "plan", *(f"wave[0].{b}" for b in loop),
    ]
    assert {s["status"] for s in after["steps"]} == {"succeeded"}
    run_fields = {k: v for k, v in after.items() if k in listed[0]}
    assert run_fields == listed[0]  # every field of the list, with the same value
    assert set(after) - set(listed[0]) == {
        "initiated_by", "cancel_requested", "workflow_version", "definition_matches", "steps",
    }

    steps = {s["path"]: s for s in after["steps"]}
    ready = steps["wave[0].ready"]
    assert ready["gate"]["timeout_seconds"] == 120  # from the wave, through `{from: w.gate_timeout_seconds}`
    assert _field(ready["input"], "deployments") == {"name": "deployments", "value": ["web"], "hidden": False}
    assert _field(steps["audit"]["output"], "resolved_images")["value"] == {"web": "ghcr.io/exampleco/web:1"}


async def test_no_secret_of_a_deployment_is_in_the_answer(app, client, auth_headers, deploy_run):
    backend = _use_kubectl(app)
    await _finish(app, deploy_run)
    assert any(IN_SECRET in m and IN_ENV in m for m in backend.applied_manifests.values())  # it did use them
    async with app.uow() as tx:
        rows = app.workflow_steps.list_for_run(tx, deploy_run)
    stored = json.dumps([[dict(r.params), dict(r.output or {})] for r in rows])
    assert IN_SECRET in stored and IN_ENV in stored  # the rows do hold them
    ciphertext = next(r for r in rows if r.step_path == "kubecfg").output["kubeconfig"]

    response = await _get(client, auth_headers)
    encoded = base64.b64encode(IN_SECRET.encode()).decode()
    for value in (IN_SECRET, encoded, IN_ENV, IN_KUBECONFIG, ciphertext, "API_TOKEN", "db-login"):
        assert value not in response.text
    steps = {s["path"]: s for s in response.json()["steps"]}
    for path, side, name in [
        ("audit", "output", "manifests"), ("audit", "output", "profile"), ("kubecfg", "output", "kubeconfig"),
        ("plan", "input", "manifests"), ("plan", "output", "waves"), ("wave[0].apply", "input", "docs"),
        ("wave[0].apply", "input", "kubeconfig"), ("wave[0].apply", "output", "changes"),
    ]:
        assert _field(steps[path][side], name) == {"name": name, "value": None, "hidden": True}


class _ApplyFails(FakeKubectlTransport):
    async def _run(self, argv, **kwargs):
        if argv[1] == "apply":
            return SubprocessResult(returncode=1, stdout=b"", stderr=b'The Deployment "web" is invalid: spec.replicas')
        return await super()._run(argv, **kwargs)


async def test_a_failed_step_says_why_and_the_rest_have_not_started(app, client, auth_headers, deploy_run):
    _use_kubectl(app, _ApplyFails(FakeKubectlBackend(), frozenset()))
    await _finish(app, deploy_run)
    body = (await _get(client, auth_headers)).json()
    steps = {s["path"]: s for s in body["steps"]}
    assert (body["status"], body["failed_step"]) == ("failed", "wave[0].apply")
    assert steps["wave[0].apply"]["error"] == {"kind": "permanent", "message": body["error"]["message"]}
    assert "spec.replicas" in body["error"]["message"]
    assert steps["wave[0].apply"]["output"] is None
    assert steps["wave[0].restore"]["status"] == "not_started"


# --- an instance -----------------------------------------------------------------------------


async def test_no_secret_of_an_instance_is_in_the_answer(app, client, auth_headers):
    sshd = FakeSshdBackend()
    app.engine._step_services.providers.update({  # noqa: SLF001
        "tart": TartProvider(TartConfig(), FakeTartTransport(FakeTartBackend(ip_on_run="192.168.64.9"), frozenset())),
        "ssh-k3s": _Ssh(SshK3sConfig(), FakeSshTransport(sshd, frozenset())),
    })
    app.instance_templates["boxes"] = InstanceTemplate(
        provider="tart", image="local-dev-base-rosetta", ssh_user="admin", entrypoint="/opt/made-up-entrypoint",
        sizes={"small": InstanceSize(vcpu=2, memory_mb=2048)}, lease_seconds=3600, max_lifetime_seconds=86400,
        secrets=("GH_TOKEN",), environment="ephemeral",
    )
    await app.services.secrets.upsert("ephemeral", "GH_TOKEN", IN_PAYLOAD, actor="api:test")
    async with app.uow() as tx:
        owner = make_owner_key(tx)
    row = make_instance_row(
        "i1", "box", owner, provider="tart", template="boxes", ssh_public_key=SSH_KEY, secret_names=("GH_TOKEN",)
    )
    app.engine._sleeper = InstantSleeper()  # noqa: SLF001
    await app.dispatcher.apply("instance", "i1", InstanceCreateRequested(at=NOW, actor="api:test"), record=row)
    for _ in range(50):
        await app.executor.drain_pending()
        tasks = [h.task for h in list(app.engine._runs.values())]  # noqa: SLF001
        if tasks:
            await asyncio.wait_for(asyncio.gather(*tasks), 20)
            break
        await asyncio.sleep(0.02)

    (listed,) = (await client.get("/api/workflows", headers=auth_headers)).json()["workflows"]
    assert (listed["workflow"], listed["status"]) == ("provision-instance-tart", "succeeded"), listed["error"]
    assert IN_PAYLOAD.encode() in sshd.boot[1]  # the VM did get it

    response = await _get(client, auth_headers, listed["id"])
    async with app.uow() as tx:
        rows = {r.step_path: r for r in app.workflow_steps.list_for_run(tx, listed["id"])}
    boot = rows["boot"].params
    for value in (
        IN_PAYLOAD, SSH_KEY, "made-up-requester", "made-up-entrypoint", boot["ssh_private_key_path"],
        json.dumps(boot["known_hosts"])[1:-1],
    ):
        assert value and value not in response.text
    steps = {s["path"]: s for s in response.json()["steps"]}
    assert [f["name"] for f in steps["boot"]["input"] if not f["hidden"]] == ["instance_id", "host"]
    assert _field(steps["vm"]["output"], "address")["value"] == "192.168.64.9"
    assert steps["create"]["undoable"] is True


# --- the run itself --------------------------------------------------------------------------


async def test_a_run_that_is_not_there_is_404(client, auth_headers):
    assert (await client.get("/api/workflows/nope", headers=auth_headers)).status_code == 404


async def test_the_permission_is_workflows_read(app, client, cluster):
    await _insert_run(app)
    refused = await client.get(f"/api/workflows/{RUN}", headers=await _key(app, environment="all", permissions=["clusters:read"]))
    assert refused.status_code == 403
    await _get(client, await _key(app, environment="all", permissions=["workflows:read"]))


async def test_a_run_of_another_environment_looks_like_one_that_is_not_there(app, client, cluster):
    await _insert_run(app)
    staging = await _key(app, environment="staging")
    hidden = await client.get(f"/api/workflows/{RUN}", headers=staging)
    missing = await client.get("/api/workflows/run-2", headers=staging)
    assert hidden.status_code == missing.status_code == 404
    assert hidden.json()["detail"].replace(RUN, "run-2") == missing.json()["detail"]
    await _get(client, await _key(app, environment="ephemeral"))


async def test_an_instance_run_follows_the_environment_of_the_instance(app, client):
    async with app.uow() as tx:
        app.repos.instances.insert(tx, make_instance_row("i1", "box", make_owner_key(tx), environment="staging"))
    await _insert_run(app, workflow="provision-instance-tart", cluster_id=None, instance_id="i1", args={"instance_id": "i1"})
    await _get(client, await _key(app, environment="staging"))
    other = await client.get(f"/api/workflows/{RUN}", headers=await _key(app, environment="ephemeral"))
    assert other.status_code == 404


async def test_a_run_without_a_workflow_file_has_no_steps(app, client, auth_headers, cluster):
    await _insert_run(app, workflow="snapshot-restore", status="succeeded")
    body = (await _get(client, auth_headers)).json()
    assert (body["definition_matches"], body["steps"], body["initiated_by"]) == (False, [], "api:test")


async def test_a_run_of_an_older_workflow_version_has_only_the_steps_that_started(app, client, auth_headers, deploy_run):
    _use_kubectl(app)
    await _finish(app, deploy_run)
    async with app.uow() as tx:
        tx.execute(text("UPDATE workflow_runs SET workflow_version = 0"))
        tx.execute(text("DELETE FROM workflow_steps WHERE step_path = 'wave[0].ready'"))
    body = (await _get(client, auth_headers)).json()
    assert (body["workflow_version"], body["definition_matches"], len(body["steps"])) == (0, False, 8)
