"""``GET /api/metrics`` (DR-0063 decision 7). Real ``build_app()`` over ``httpx.ASGITransport``; the collector's
ssh and kubectl providers are the real ones over the conformance fake transports. No Mock, no patch.

The rule under test: the endpoint shows exactly the instances and clusters the existing list routes show to the
same key (minus what is destroyed), another key's instance is 404 as on ``GET /api/instances/{id}``, another
environment is 403, and no permission is new.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text

from seedpod.core.instance_template import InstanceSize, InstanceTemplate
from seedpod.engine.steps.cluster import SshIdentity
from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from seedpod.providers.ssh_k3s import SshK3sConfig, SshK3sProvider
from tests.api.test_clusters import _birth_cluster, _promote_to_active, _set_kubeconfig
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport
from tests.conformance.fake_sshd import FakeSshdBackend, FakeSshTransport
from tests.runtime.conftest import make_instance_row, make_owner_key

_HOSTS = "10.0.0.5 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI1\n"
_TEMPLATE = InstanceTemplate(
    provider="fake", image="img", ssh_user="admin", entrypoint="/opt/boot", lease_seconds=3600,
    max_lifetime_seconds=7200, sizes={"small": InstanceSize(vcpu=2, memory_mb=2048, hourly_price=0.5)},
)


@pytest.fixture
async def app(make_app):
    a = await make_app()
    a.instance_templates = {"ubuntu": _TEMPLATE}
    a.metrics._ssh = SshK3sProvider(SshK3sConfig(), FakeSshTransport(FakeSshdBackend(), frozenset()))
    a.metrics._kubectl = KubectlProvider(KubectlConfig(), FakeKubectlTransport(FakeKubectlBackend(), frozenset()))
    a.metrics._ssh_identities = {"fake": SshIdentity(user="admin", private_key_path="/tmp/fake-key")}
    return a


async def _key(app, name, *, environment="all", permissions=("*",)):
    record, plaintext = await app.services.api_keys.create_api_key(
        username=name, environment=environment, permissions=list(permissions)
    )
    return {"Authorization": f"Bearer {plaintext}"}, record.id


async def _instance(app, instance_id, slug, owner, *, status="active", environment="ephemeral", **over):
    async with app.uow() as tx:
        app.repos.instances.insert(
            tx, make_instance_row(
                instance_id, slug, owner, status=status, environment=environment,
                address=over.pop("address", "10.0.0.5"), known_hosts=_HOSTS, **over,
            ),
        )


async def _owner(app):
    async with app.uow() as tx:
        return make_owner_key(tx)


async def _active_cluster(app, cluster_id, slug, *, environment="ephemeral"):
    await _birth_cluster(app, cluster_id, slug=slug, environment=environment)
    await _promote_to_active(app, cluster_id)
    await _set_kubeconfig(app, cluster_id, environment=environment)


def _ids(body, kind):
    return {e["id"] for e in body[kind]}


# ---------------------------------------------------------------------------
# Who may ask
# ---------------------------------------------------------------------------


async def test_no_key_is_401(client):
    assert (await client.get("/api/metrics")).status_code == 401


async def test_a_key_with_neither_read_permission_is_403(app, client):
    headers, _ = await _key(app, "a", permissions=("deployments:read", "secrets:read"))
    response = await client.get("/api/metrics", headers=headers)
    assert response.status_code == 403 and "instances:read or clusters:read" in response.json()["detail"]


async def test_each_read_permission_gives_its_own_part_only(app, client):
    await _active_cluster(app, "c1", "demo")
    only_instances, a_id = await _key(app, "a", permissions=("instances:read",))
    only_clusters, _ = await _key(app, "b", permissions=("clusters:read",))
    category_wildcards, c_id = await _key(app, "c", permissions=("instances:*", "clusters:*"))
    await _instance(app, "i1", "box", a_id)
    await _instance(app, "i2", "box-2", c_id)
    a = (await client.get("/api/metrics", headers=only_instances)).json()
    b = (await client.get("/api/metrics", headers=only_clusters)).json()
    c = (await client.get("/api/metrics", headers=category_wildcards)).json()
    assert (_ids(a, "instances"), _ids(a, "clusters")) == ({"i1"}, set())
    assert (_ids(b, "instances"), _ids(b, "clusters")) == (set(), {"c1"})
    assert (_ids(c, "instances"), _ids(c, "clusters")) == ({"i2"}, {"c1"})


async def test_asking_for_one_item_needs_that_items_permission(app, client):
    await _active_cluster(app, "c1", "demo")
    await _instance(app, "i1", "box", await _owner(app))
    only_instances, _ = await _key(app, "a", permissions=("instances:read",))
    only_clusters, _ = await _key(app, "b", permissions=("clusters:read",))
    assert (await client.get("/api/metrics?cluster=c1", headers=only_instances)).status_code == 403
    assert (await client.get("/api/metrics?instance=i1", headers=only_clusters)).status_code == 403


# ---------------------------------------------------------------------------
# The same answer as the list routes
# ---------------------------------------------------------------------------


async def test_the_list_is_what_the_list_routes_give_the_same_key(app, client):
    alice, alice_id = await _key(app, "alice", permissions=("instances:*", "clusters:*"))
    bob, bob_id = await _key(app, "bob", permissions=("instances:*", "clusters:*"))
    staging, _ = await _key(app, "staging", environment="staging", permissions=("*",))
    everyone, _ = await _key(app, "root", permissions=("*",))
    await _instance(app, "ia", "a-box", alice_id)
    await _instance(app, "ib", "b-box", bob_id)
    await _instance(app, "is", "s-box", bob_id, environment="staging")
    await _instance(app, "id", "d-box", alice_id, status="destroyed")
    await _instance(app, "ip", "p-box", alice_id, status="provisioning")
    await _active_cluster(app, "ce", "eph")
    await _active_cluster(app, "cs", "stg", environment="staging")
    for headers in (alice, bob, staging, everyone):
        metrics = (await client.get("/api/metrics", headers=headers)).json()
        listed_instances = {i["id"] for i in (await client.get("/api/instances", headers=headers)).json()["instances"] if i["status"] != "destroyed"}
        listed_clusters = {c["id"] for c in (await client.get("/api/clusters", headers=headers)).json()["clusters"]}
        assert _ids(metrics, "instances") == listed_instances
        assert _ids(metrics, "clusters") == listed_clusters
    alice_sees = (await client.get("/api/metrics", headers=alice)).json()
    assert _ids(alice_sees, "instances") == {"ia", "ip"}  # her own, and neither the destroyed one nor Bob's
    assert _ids((await client.get("/api/metrics", headers=staging)).json(), "instances") == {"is"}
    assert _ids((await client.get("/api/metrics", headers=everyone)).json(), "instances") == {"ia", "ib", "is", "ip"}


async def test_another_keys_instance_is_404_exactly_as_on_the_instance_route(app, client):
    alice, alice_id = await _key(app, "alice", permissions=("instances:*",))
    bob, _ = await _key(app, "bob", permissions=("instances:*",))
    await _instance(app, "ia", "a-box", alice_id)
    for ref in ("ia", "a-box", "nope"):
        theirs = await client.get(f"/api/instances/{ref}", headers=bob)
        ours = await client.get(f"/api/metrics?instance={ref}", headers=bob)
        assert (ours.status_code, ours.json()) == (theirs.status_code, theirs.json())
        assert ours.status_code == 404
    assert (await client.get("/api/metrics?instance=a-box", headers=alice)).status_code == 200


async def test_an_instance_of_another_environment_is_403_as_on_the_instance_route(app, client):
    staging, _ = await _key(app, "s", environment="staging", permissions=("*",))
    await _instance(app, "ia", "a-box", await _owner(app), environment="ephemeral")
    theirs = await client.get("/api/instances/ia", headers=staging)
    ours = await client.get("/api/metrics?instance=ia", headers=staging)
    assert (ours.status_code, ours.json()) == (theirs.status_code, theirs.json()) and ours.status_code == 403


async def test_a_cluster_of_another_environment_is_403_and_an_unknown_one_404_as_on_the_cluster_route(app, client):
    await _active_cluster(app, "ce", "eph")
    staging, _ = await _key(app, "s", environment="staging", permissions=("*",))
    for ref in ("ce", "nope"):
        theirs = await client.get(f"/api/clusters/{ref}", headers=staging)
        ours = await client.get(f"/api/metrics?cluster={ref}", headers=staging)
        assert (ours.status_code, ours.json()) == (theirs.status_code, theirs.json())
    assert (await client.get("/api/metrics?cluster=ce", headers=staging)).status_code == 403
    assert (await client.get("/api/metrics?cluster=nope", headers=staging)).status_code == 404


@pytest.mark.parametrize(
    "query",
    ["instance=a&cluster=b", "namespace=default", "pod=x", "cluster=ce&pod=x", "instance=ia&namespace=default"],
)
async def test_parameters_that_do_not_go_together_are_422(app, client, query):
    headers, _ = await _key(app, "root")
    assert (await client.get(f"/api/metrics?{query}", headers=headers)).status_code == 422


# ---------------------------------------------------------------------------
# What it says
# ---------------------------------------------------------------------------


async def test_before_any_pass_an_entity_is_listed_with_no_data_and_not_left_out(app, client):
    headers, _ = await _key(app, "root")
    await _instance(app, "ia", "a-box", await _owner(app))
    await _active_cluster(app, "ce", "eph")
    body = (await client.get("/api/metrics", headers=headers)).json()
    (inst,), (clus,) = body["instances"], body["clusters"]
    assert inst["current"] is None and inst["sampled_at"] is None and inst["series"]["t"] == []
    assert clus["current"] is None and clus["nodes_total"] == 0 and clus["nodes_reporting"] == 0
    assert body["collecting"] is False and body["interval_seconds"] == 15.0 and body["window_seconds"] == 3600


async def test_figures_and_the_hours_series_after_a_pass(app, client):
    headers, _ = await _key(app, "root")
    await _instance(app, "ia", "a-box", await _owner(app))
    await _active_cluster(app, "ce", "eph")
    await app.metrics.tick()
    body = (await client.get("/api/metrics", headers=headers)).json()
    (inst,), (clus,) = body["instances"], body["clusters"]
    assert (inst["id"], inst["slug"], inst["status"]) == ("ia", "a-box", "active")
    assert inst["current"]["memory_percent"] == 50.0 and inst["current"]["pressure_percent"] == 1.5
    assert inst["current"]["swap_total_bytes"] == 4194304 * 1024 and inst["current"]["disk_percent"] == pytest.approx(25.0, abs=0.01)
    assert inst["sampled_at"] == body["now"] and len(inst["series"]["t"]) == 1
    assert inst["series"]["memory_percent"] == [50.0]
    assert clus["current"]["cpu_percent"] == 25.0 and (clus["nodes_total"], clus["nodes_reporting"]) == (1, 1)
    assert "nodes" not in clus and "pods" not in clus  # the overview is light; one cluster has the detail


async def test_a_cluster_asked_for_by_itself_has_nodes_pods_and_containers(app, client):
    headers, _ = await _key(app, "root")
    await _active_cluster(app, "ce", "eph")
    await app.metrics.tick()
    (clus,) = (await client.get("/api/metrics?cluster=eph", headers=headers)).json()["clusters"]  # by slug too
    (node,) = clus["nodes"]
    (pod,) = clus["pods"]
    (container,) = pod["containers"]
    assert node["name"] == "node-1" and node["current"]["cpu_percent"] == 25.0 and node["series"]["t"]
    assert (pod["namespace"], pod["name"]) == ("default", "web-abc123")
    assert pod["current"] == {"cpu_millicores": 250.0, "memory_bytes": 100 * 1024**2, "swap_bytes": None}
    assert container["name"] == "web" and container["current"]["cpu_millicores"] == 250.0
    assert "series" not in pod and "series" not in container  # the answer must not grow with the pods
    assert clus["allocatable"] == {"cpu_millicores": 3800, "memory_bytes": 7 * 1024**3}


async def test_a_pod_can_be_asked_for_alone(app, client):
    headers, _ = await _key(app, "root")
    await _active_cluster(app, "ce", "eph")
    await app.metrics.tick()
    one = (await client.get("/api/metrics?cluster=ce&namespace=default&pod=web-abc123", headers=headers)).json()["clusters"][0]
    assert [p["name"] for p in one["pods"]] == ["web-abc123"]
    assert one["pods"][0]["series"]["cpu_millicores"] == [250.0]  # the hour is sent for the one pod asked for
    assert one["pods"][0]["containers"][0]["series"]["memory_bytes"] == [100 * 1024**2]
    none = (await client.get("/api/metrics?cluster=ce&namespace=default&pod=other", headers=headers)).json()["clusters"][0]
    assert none["pods"] == [] and none["nodes"]
    in_namespace = (await client.get("/api/metrics?cluster=ce&namespace=kube-system", headers=headers)).json()["clusters"][0]
    assert in_namespace["pods"] == []


async def test_an_instance_that_could_not_be_read_is_listed_as_no_data(app, client):
    headers, _ = await _key(app, "root")
    await _instance(app, "ia", "a-box", await _owner(app))
    app.metrics._ssh = SshK3sProvider(SshK3sConfig(), FakeSshTransport(FakeSshdBackend(stats_stdout=b"garbage"), frozenset()))
    await app.metrics.tick()
    (inst,) = (await client.get("/api/metrics", headers=headers)).json()["instances"]
    assert inst["status"] == "active" and inst["current"] is None
    assert inst["series"]["memory_percent"] == [None] and len(inst["series"]["t"]) == 1  # a gap, not a missing instance


async def test_an_instance_that_is_not_active_has_no_data_and_is_still_listed(app, client):
    headers, _ = await _key(app, "root")
    await _instance(app, "ia", "a-box", await _owner(app), status="provisioning", address=None)
    await app.metrics.tick()
    (inst,) = (await client.get("/api/metrics", headers=headers)).json()["instances"]
    assert (inst["status"], inst["current"]) == ("provisioning", None)


async def test_the_response_carries_nothing_that_is_not_a_figure_or_a_name(app, client):
    headers, _ = await _key(app, "root")
    await _instance(app, "ia", "a-box", await _owner(app))
    await _active_cluster(app, "ce", "eph")
    await app.metrics.tick()
    text_ = (await client.get("/api/metrics", headers=headers)).text + (await client.get("/api/metrics?cluster=ce", headers=headers)).text
    for secret in ("ssh-ed25519", "fake-token", "/tmp/fake-key", "10.0.0.5", "kubeconfig", "known_hosts", "10.96.0.1"):
        assert secret not in text_


async def test_a_get_writes_nothing(app, client):
    headers, _ = await _key(app, "root")
    await _instance(app, "ia", "a-box", await _owner(app))
    await _active_cluster(app, "ce", "eph")
    await app.metrics.tick()

    async def counts():
        out = {}
        async with app.uow() as tx:
            for table in ("instances", "clusters", "effects_outbox", "timers", "instance_state_audits", "cluster_state_audits", "api_keys"):
                out[table] = tx.execute(text(f"SELECT COUNT(*), COALESCE(MAX(updated_at), '') FROM {table}" if table in ("instances", "clusters") else f"SELECT COUNT(*) FROM {table}")).all()
        return out

    before = await counts()
    for url in ("/api/metrics", "/api/metrics?cluster=ce", "/api/metrics?instance=ia"):
        assert (await client.get(url, headers=headers)).status_code == 200
    after = await counts()
    assert {k: v for k, v in after.items() if k != "api_keys"} == {k: v for k, v in before.items() if k != "api_keys"}
