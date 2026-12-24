"""``GET /api/costs`` and the cost and size fields of clusters and instances (DR-0075). Real ``build_app()``
over ``httpx.ASGITransport``; the state changes go through ``Dispatcher.apply()``. No Mock, no patch.

The provider is ``fake``, which counts as billed and has no provision workflow, so no run moves a cluster
while a test reads it. The 672 hour cap is DigitalOcean's; ``tests/core/test_costs.py`` covers it."""

from __future__ import annotations

import dataclasses
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

from seedpod.core.events import (
    CreateRequested,
    DestroyDue,
    DestroyRequested,
    DestroySucceeded,
    InfraAllocated,
    InfraRunningObserved,
    InstanceResourcesAllocated,
    ProvisionFailed,
    RetryRequested,
)
from seedpod.core.instance_template import InstanceSize, InstanceTemplate
from seedpod.data.repositories import WorkflowStepRow
from tests.api.test_clusters import _birth_discovered_cluster, _birth_row, _promote_to_active
from tests.runtime.conftest import make_instance_row, make_owner_key, make_run_row

START = datetime(2026, 7, 31, 20, 0, 0, tzinfo=UTC)
PRICE = 0.5
_TEMPLATE = InstanceTemplate(
    provider="fake", image="img", ssh_user="root", entrypoint="/opt/boot", lease_seconds=3600,
    max_lifetime_seconds=7200, sizes={"small": InstanceSize(vcpu=2, memory_mb=2048, disk_gb=30, provider_size="s-2", hourly_price=PRICE)},
)
_SPEC = {"node_specification": {"cpu_cores": 4, "memory_gb": 8, "disk_gb": 25, "region_hint": "europe-west"}}


@pytest.fixture
async def app(make_app):
    a = await make_app()
    a.instance_templates = {"ubuntu": _TEMPLATE}
    a.clock.set(START)
    return a


async def _key(app, name="admin", *, environment="all", permissions=("*",)):
    record, plaintext = await app.services.api_keys.create_api_key(
        username=name, environment=environment, permissions=list(permissions)
    )
    return {"Authorization": f"Bearer {plaintext}"}, record.id


async def _apply(app, aggregate, aggregate_id, event_type, *, hours=None, actor="engine:run:r1", **fields):
    if hours is not None:
        app.clock.set(START + timedelta(hours=hours))
    await app.dispatcher.apply(aggregate, aggregate_id, event_type(at=app.clock.now(), actor=actor, **fields))


async def _cluster(app, cluster_id, *, provider="fake", environment="ephemeral", config=None, actor="api:ci"):
    now = app.clock.now()
    row = _birth_row(cluster_id, slug=f"{cluster_id}-slug", environment=environment, now=now)
    row = dataclasses.replace(row, provider=provider, provider_config=dict(_SPEC if config is None else config))
    await app.dispatcher.apply("cluster", cluster_id, CreateRequested(at=now, actor=actor), record=row)


async def _allocate(app, cluster_id, *, price=PRICE, hours=None):
    await _apply(
        app, "cluster", cluster_id, InfraAllocated, hours=hours, resource_ids={"droplet_id": "1"},
        provider_size="s-4vcpu-8gb", hourly_price=price, size_vcpu=4, size_memory_mb=8192, size_disk_gb=160,
    )


async def _destroy(app, cluster_id, *, hours):
    await _apply(app, "cluster", cluster_id, DestroyRequested, hours=hours, actor="api:ci")
    await _apply(app, "cluster", cluster_id, DestroyDue, actor="timer:destroy")
    await _apply(app, "cluster", cluster_id, DestroySucceeded)


async def _costs(client, headers, **params):
    response = await client.get("/api/costs", headers=headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _months(body):
    return {m["month"]: m for m in body["months"]}


async def test_a_cluster_answer_has_both_sizes_and_its_price_and_cost(app, client):
    headers, _ = await _key(app)
    await _cluster(app, "c1")
    await _allocate(app, "c1")
    app.clock.set(START + timedelta(hours=2))

    one = (await client.get("/api/clusters/c1", headers=headers)).json()
    (listed,) = (await client.get("/api/clusters", headers=headers)).json()["clusters"]
    assert one == listed
    assert one["node_size"] == {
        "requested": {"name": None, "vcpu": 4, "memory_mb": 8192, "disk_gb": 25},
        "selected": {"name": "s-4vcpu-8gb", "vcpu": 4, "memory_mb": 8192, "disk_gb": 160},
    }
    assert (one["billed"], one["hourly_price"], one["price_estimated"], one["cost"]) == (True, PRICE, False, 1.0)
    assert (one["cost_per_hour"], one["total_cost"]) == (PRICE, 1.0)


async def test_not_known_is_null_and_the_old_fields_are_zero(app, client):
    headers, _ = await _key(app)
    await _cluster(app, "c1", config={"deployment_profile": "x"})
    one = (await client.get("/api/clusters/c1", headers=headers)).json()
    assert one["node_size"] == {"requested": None, "selected": None}
    assert (one["billed"], one["hourly_price"], one["cost"]) == (True, None, None)
    assert (one["cost_per_hour"], one["total_cost"]) == (0, 0)


async def test_a_provider_that_does_not_bill_has_no_price_and_is_not_in_the_costs(app, client):
    headers, key_id = await _key(app)
    await _cluster(app, "c1", provider="kind")
    await _allocate(app, "c1", price=None)
    async with app.uow() as tx:
        app.repos.instances.insert(
            tx, make_instance_row("i1", "box", key_id, provider="tart", status="active", hourly_price=PRICE,
                                  resource_ids={"tart_vm_name": "spi-box"}))
    one = (await client.get("/api/clusters/c1", headers=headers)).json()
    box = (await client.get("/api/instances/i1", headers=headers)).json()
    assert (one["billed"], one["hourly_price"], one["cost"]) == (False, None, None)
    assert (box["billed"], box["hourly_price"], box["cost"]) == (False, None, None)
    body = await _costs(client, headers)
    assert (body["items"], body["months"], body["running"]) == ([], [], 0)


async def test_a_backfilled_price_says_it_is_an_estimate_until_a_create_reports_one(app, client):
    headers, _ = await _key(app)
    await _cluster(app, "c1")
    await _allocate(app, "c1", price=None)
    async with app.uow() as tx:
        assert app.repos.clusters.set_estimated_price(
            tx, "c1", hourly_price=PRICE, size_vcpu=None, size_memory_mb=None, size_disk_gb=None)
    await _apply(app, "cluster", "c1", ProvisionFailed, hours=1, reason="x")  # a later transition keeps it
    one = (await client.get("/api/clusters/c1", headers=headers)).json()
    assert (one["hourly_price"], one["price_estimated"]) == (PRICE, True)
    body = await _costs(client, headers)
    assert body["months"][0]["estimated"] and body["items"][0]["price_estimated"]
    assert body["rate_estimated"] is True

    await _apply(app, "cluster", "c1", RetryRequested, actor="api:ci")
    await _allocate(app, "c1", price=0.75)
    one = (await client.get("/api/clusters/c1", headers=headers)).json()
    assert (one["hourly_price"], one["price_estimated"]) == (0.75, False)


async def test_the_items_and_the_month_totals_agree_across_a_month_boundary(app, client):
    headers, _ = await _key(app)
    await _cluster(app, "c1")
    await _allocate(app, "c1")  # 31 July 20:00
    await _promote_to_active(app, "c1")
    await _destroy(app, "c1", hours=10)  # 1 August 06:00
    app.clock.set(START + timedelta(days=3))

    july = await _costs(client, headers, month="2026-07")
    august = await _costs(client, headers)
    assert august["month"] == "2026-08"
    assert [m["month"] for m in august["months"]] == ["2026-08", "2026-07"]
    assert (july["items"][0]["hours"], july["items"][0]["cost"]) == (4, 2.0)
    assert (august["items"][0]["hours"], august["items"][0]["cost"]) == (6, 3.0)
    assert (_months(august)["2026-07"]["cost"], _months(august)["2026-07"]["clusters"]) == (2.0, 2.0)
    assert (await client.get("/api/clusters/c1", headers=headers)).json()["cost"] == 5.0
    item = august["items"][0]
    assert item == {
        "kind": "cluster", "id": "c1", "name": "c1", "slug": "c1-slug", "status": "destroyed", "environment": "ephemeral",
        "repository": "exampleco-core", "branch": "feature/x", "template": None, "created_by": "api:ci",
        "provider": "fake", "size": "s-4vcpu-8gb", "hourly_price": PRICE, "price_estimated": False,
        "running": False, "started_at": START.isoformat(), "ended_at": (START + timedelta(hours=10)).isoformat(),
        "hours": 6, "cost": 3.0,
    }
    assert (august["running"], august["rate_per_hour"], august["currency"]) == (0, 0, "USD")
    assert (await _costs(client, headers, month="2026-09"))["items"] == []


async def test_a_zombie_costs_again(app, client):
    headers, _ = await _key(app)
    await _cluster(app, "c1")
    await _allocate(app, "c1")
    await _promote_to_active(app, "c1")
    await _destroy(app, "c1", hours=1)
    await _apply(app, "cluster", "c1", InfraRunningObserved, hours=5, actor="reconciler")
    app.clock.set(START + timedelta(hours=7))

    body = await _costs(client, headers)  # August: the zombie was seen at 01:00
    assert (body["items"][0]["running"], body["items"][0]["ended_at"], body["running"]) == (True, None, 1)
    assert (body["rate_per_hour"], body["items"][0]["hours"]) == (PRICE, 2)
    assert (await client.get("/api/clusters/c1", headers=headers)).json()["cost"] == 3 * PRICE  # 1 h before


@pytest.mark.parametrize(("undo", "cost", "running"), [("done", 1.0, 0), ("failed", 5.0, 1)])
async def test_a_failed_provision_costs_until_the_undo_of_the_create_is_done(app, client, undo, cost, running):
    headers, _ = await _key(app)
    await _cluster(app, "c1")
    await _allocate(app, "c1")
    async with app.uow() as tx:
        app.repos.workflow_runs.insert(
            tx, make_run_row("r1", "c1", workflow="provision-digitalocean", status="failed", started_at=START,
                             finished_at=START + timedelta(hours=2)))
        app.workflow_steps.insert(tx, WorkflowStepRow(
            run_id="r1", step_path="create", verb="infra.create_instance", status="succeeded", attempt=1,
            interrupted_count=0, params={}, notes={}, output=None, undo_status=undo, error=None, started_at=START,
            finished_at=START,
        ))
    await _apply(app, "cluster", "c1", ProvisionFailed, hours=2, reason="boom")
    app.clock.set(START + timedelta(hours=10))

    body = await _costs(client, headers, month="2026-07")
    assert (body["running"], body["items"][0]["hours"]) == (running, 2 if undo == "done" else 4)
    assert body["items"][0]["cost"] == (cost if undo == "done" else 2.0)
    assert (await client.get("/api/clusters/c1", headers=headers)).json()["cost"] == cost


async def test_an_allocation_without_the_new_fields_records_no_price(app, client):
    """A workflow file from before DR-0075 sends only the ids and the size."""
    headers, _ = await _key(app)
    await _cluster(app, "c1")
    await _apply(app, "cluster", "c1", InfraAllocated, resource_ids={"droplet_id": "1"}, provider_size="s-4vcpu-8gb")
    one = (await client.get("/api/clusters/c1", headers=headers)).json()
    assert (one["hourly_price"], one["cost"]) == (None, None)
    assert one["node_size"]["selected"] == {"name": "s-4vcpu-8gb", "vcpu": None, "memory_mb": None, "disk_gb": None}
    body = await _costs(client, headers)
    assert (body["items"][0]["cost"], body["months"][0]["unpriced"], body["months"][0]["cost"]) == (None, 1, 0)
    assert (body["running"], body["running_unpriced"], body["rate_per_hour"], body["rate_estimated"]) == (1, 1, 0, False)


async def test_a_discovered_cluster_costs_from_its_birth_and_has_no_requested_size(app, client):
    headers, _ = await _key(app)
    await _birth_discovered_cluster(app, "d1", slug="found")
    one = (await client.get("/api/clusters/d1", headers=headers)).json()
    assert one["node_size"]["requested"] is None
    assert one["billed"]  # the "fake" provider of these tests bills
    assert (await _costs(client, headers))["running"] == 1


async def test_an_instance_answer_and_item(app, client):
    headers, key_id = await _key(app)
    async with app.uow() as tx:
        app.repos.instances.insert(
            tx, make_instance_row("i1", "box", key_id, provider="fake", vcpu=2, memory_mb=2048,
                                  hourly_price=PRICE, created_at=START))
    async with app.uow() as tx:  # born by hand in `new`: give it what a create would
        tx.execute(text("UPDATE instances SET status='provisioning'"))
    await _apply(app, "instance", "i1", InstanceResourcesAllocated, resource_ids={"droplet_id": "7"},
                 provider_size="s-2", size_vcpu=2, size_memory_mb=4096, size_disk_gb=80)
    app.clock.set(START + timedelta(hours=3))

    one = (await client.get("/api/instances/i1", headers=headers)).json()
    assert one["node_size"] == {
        "requested": {"name": "small", "vcpu": 2, "memory_mb": 2048, "disk_gb": 30},
        "selected": {"name": "s-2", "vcpu": 2, "memory_mb": 4096, "disk_gb": 80},
    }
    assert (one["billed"], one["hourly_price"], one["price_estimated"], one["cost"]) == (True, PRICE, False, 1.5)
    assert (await client.get("/api/instances", headers=headers)).json()["instances"] == [one]
    (item,) = (await _costs(client, headers, month="2026-07"))["items"]
    assert (item["kind"], item["name"], item["template"], item["repository"], item["size"], item["cost"]) == (
        "instance", "box", "ubuntu", None, "s-2", 1.5)


async def _two_of_each(app):
    """Cluster and instance in each of two environments; the instances belong to two keys."""
    async with app.uow() as tx:
        other = make_owner_key(tx)
    mine_headers, mine = await _key(app, "mine", permissions=("clusters:read", "instances:read"))
    for name, environment in (("c-eph", "ephemeral"), ("c-prod", "production")):
        await _cluster(app, name, environment=environment)
        await _allocate(app, name)
    async with app.uow() as tx:
        for instance_id, owner, environment in (("i-mine", mine, "ephemeral"), ("i-theirs", other, "ephemeral")):
            app.repos.instances.insert(tx, make_instance_row(
                instance_id, instance_id, owner, provider="fake", environment=environment,
                status="active", resource_ids={"droplet_id": "1"}, hourly_price=PRICE, created_at=START))
    return mine_headers


def _ids(body):
    return {i["id"] for i in body["items"]}


async def test_a_key_sees_its_own_instances_and_the_clusters_of_its_environment(app, client):
    await _two_of_each(app)
    async with app.uow() as tx:
        owner = app.repos.instances.get(tx, "i-mine").owner_key_id
    admin, _ = await _key(app, "admin2")
    assert _ids(await _costs(client, admin)) == {"c-eph", "c-prod", "i-mine", "i-theirs"}

    scoped, scoped_id = await _key(app, "scoped", environment="ephemeral", permissions=("clusters:read", "instances:read"))
    body = await _costs(client, scoped)
    assert _ids(body) == {"c-eph"}  # no instance of its own, and no production cluster
    assert body["running"] == 1 and body["rate_per_hour"] == PRICE
    assert owner != scoped_id


async def test_each_permission_gives_only_its_part(app, client):
    mine = await _two_of_each(app)
    assert _ids(await _costs(client, mine)) == {"c-eph", "c-prod", "i-mine"}
    only_clusters, _ = await _key(app, "c", permissions=("clusters:read",))
    assert _ids(await _costs(client, only_clusters)) == {"c-eph", "c-prod"}
    only_instances, _ = await _key(app, "i", permissions=("instances:read",))
    assert _ids(await _costs(client, only_instances)) == set()
    neither, _ = await _key(app, "n", permissions=("deployments:read",))
    assert (await client.get("/api/costs", headers=neither)).status_code == 403
    assert (await client.get("/api/costs")).status_code == 401


@pytest.mark.parametrize("month", ["2026", "2026-13", "july", "", "2026-07-01"])
async def test_a_month_that_is_not_yyyy_mm_is_422(app, client, month):
    headers, _ = await _key(app)
    assert (await client.get("/api/costs", headers=headers, params={"month": month})).status_code == 422
