"""``/api/instances`` (DR-0055 decisions 5 to 9): admission, ownership, DR-0054 scope, renew and
destroy. Real ``build_app()`` over ``httpx.ASGITransport``; no Mock/patch (CLAUDE.md). Templates and
limits are set on the app, as the factory would load them. The ``fake`` provider has no provision
workflow, so no run moves an instance while a test reads it.
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import text

from seedpod.core.events import InstanceResourcesAllocated
from seedpod.core.instance_limits import InstanceLimits
from seedpod.core.instance_template import InstanceSize, InstanceTemplate, SizeEquivalent
from tests.runtime.conftest import NOW, make_instance_row, make_owner_key

KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA user@host"
_SIZES = {"small": InstanceSize(vcpu=2, memory_mb=2048, hourly_price=0.5), "unpriced": InstanceSize(vcpu=1, memory_mb=512)}
_BASE = {"image": "img", "ssh_user": "admin", "entrypoint": "/opt/boot", "sizes": _SIZES}
TEMPLATES = {
    "ubuntu": InstanceTemplate(provider="fake", lease_seconds=3600, max_lifetime_seconds=7200, **_BASE),
    "remote": InstanceTemplate(
        provider="digitalocean", lease_seconds=3600, max_lifetime_seconds=7200,
        **{**_BASE, "sizes": {n: z.model_copy(update={"provider_size": "s-1vcpu-1gb"}) for n, z in _SIZES.items()}},  # DR-0056
    ),
}


@pytest.fixture
async def app(make_app):
    a = await make_app()
    a.instance_templates = TEMPLATES
    return a


async def _key(app, name="a", environment="all", permissions=("instances:*",)):
    record, plaintext = await app.services.api_keys.create_api_key(
        username=name, environment=environment, permissions=list(permissions)
    )
    return {"Authorization": f"Bearer {plaintext}"}, record.id


def _body(**over):
    return {"slug": "box", "template": "ubuntu", "size": "small", "environment": "ephemeral", "ssh_public_key": KEY, **over}


async def _insert(app, instance_id="i1", slug="box", owner=None, **over) -> int:
    """A row born by hand, in any status. Returns its owner key id."""
    async with app.uow() as tx:
        owner = owner or make_owner_key(tx)
        app.repos.instances.insert(tx, make_instance_row(instance_id, slug, owner, **over))
    return owner


async def _all(app, sql: str):
    async with app.uow() as tx:
        return tx.execute(text(sql)).all()


async def test_create_births_the_instance_with_its_timer_and_run(app, client):
    headers, key_id = await _key(app)
    response = await client.post("/api/instances", headers=headers, json=_body(lease_seconds=1800))
    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["status"], body["owner_key_id"], body["provider"], body["vcpu"], body["hourly_price"]) == (
        "provisioning", key_id, "fake", 2, 0.5,
    )
    assert body["expires_at"] == (NOW + timedelta(seconds=1800)).isoformat()
    assert body["hard_expires_at"] == (NOW + timedelta(seconds=7200)).isoformat()
    assert not {"known_hosts", "ssh_public_key", "resource_ids"} & body.keys()

    async with app.uow() as tx:
        row = app.repos.instances.get(tx, body["id"])
    assert (row.ssh_public_key, row.lease_seconds) == (KEY, 1800)
    assert await _all(app, "SELECT aggregate_type, timer_key FROM timers") == [("instance", "expiry")]
    assert await _all(app, "SELECT kind FROM effects_outbox WHERE aggregate_type = 'instance' AND kind = 'run_workflow'")


@pytest.mark.parametrize(
    "over",
    [
        {"template": "nope"}, {"size": "huge"}, {"size": "unpriced"}, {"template": "remote"},  # not configured here
        {"ssh_public_key": f"{KEY}\nssh-rsa AAAA"}, {"boot_secret": "x"}, {"slug": "Bad Slug"}, {"slug": "box\n"}, {"slug": "-x"}, {"slug": "0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d"},
        {"environment": "all"}, {"environment": "prod"}, {"lease_seconds": 7201}, {"lease_seconds": 0},
    ],
)
async def test_a_bad_request_is_422_and_leaves_no_row(app, client, over):
    headers, _ = await _key(app)
    response = await client.post("/api/instances", headers=headers, json=_body(**over))
    assert response.status_code == 422, response.text
    assert await _all(app, "SELECT id FROM instances") == []


@pytest.mark.parametrize("status", ["provisioning", "destroyed"])
async def test_a_slug_is_never_reused_even_after_destroyed(app, client, status):
    await _insert(app, status=status)
    headers, _ = await _key(app)
    response = await client.post("/api/instances", headers=headers, json=_body())
    assert response.status_code == 409, response.text


@pytest.mark.parametrize(
    ("existing", "limits", "expected"),
    [
        ("active", {"per_key": {"count": 1}}, "per_key.count"),
        ("active", {"per_key": {"vcpu": 3}}, "per_key.vcpu"),
        ("active", {"per_environment": {"memory_mb": 4000}}, "per_environment.memory_mb"),
        ("active", {"per_provider": {"fake": {"hourly_spend": 0.9}}}, "per_provider.hourly_spend"),
        ("destroyed", {"per_key": {"count": 1}}, None),  # a destroyed instance holds nothing
    ],
)
async def test_a_limit_is_429_naming_it_and_leaves_no_row(app, client, existing, limits, expected):
    headers, key_id = await _key(app)
    await _insert(app, "i0", "other", owner=key_id, status=existing, vcpu=2, memory_mb=2048, hourly_price=0.5)
    app.instance_limits = InstanceLimits.model_validate(limits)
    response = await client.post("/api/instances", headers=headers, json=_body())
    if expected is None:
        assert response.status_code == 201, response.text
        return
    assert response.status_code == 429 and expected in response.json()["detail"]
    assert len(await _all(app, "SELECT id FROM instances")) == 1


# --- DR-0061 decision 6: admission counts the highest price of a size and its equivalents ---------------------

# `model_construct` skips the validator that keeps equivalents to a digitalocean template: this app has only
# the `fake` provider, and admission reads nothing but the size.
_EQUIVALENT_SIZES = {
    "small": InstanceSize(
        vcpu=2, memory_mb=2048, hourly_price=0.5, provider_size="s-2vcpu-4gb",
        equivalents=(SizeEquivalent(provider_size="s-2vcpu-4gb-amd", hourly_price=0.6),),
    )
}


@pytest.fixture
def equivalents_app(app):
    app.instance_templates = {
        "ubuntu": InstanceTemplate.model_construct(
            provider="fake", image="img", ssh_user="admin", entrypoint="/opt/boot", sizes=_EQUIVALENT_SIZES,
            region=None, lease_seconds=3600, max_lifetime_seconds=7200, secrets=(), environment=None,
            login_user="agent", description=None,
        )
    }
    return app


async def test_admission_counts_the_highest_price_and_the_row_holds_it_until_the_create_reports_the_real_one(
    equivalents_app, client
):
    app = equivalents_app
    headers, _ = await _key(app)
    body = (await client.post("/api/instances", headers=headers, json=_body())).json()
    assert body["hourly_price"] == 0.6  # the dearer equivalent: the create may use it
    assert (await client.get(f"/api/instances/{body['id']}", headers=headers)).json()["hourly_price"] == 0.6

    # The create then reports the size it made and the template's price for it, through Dispatcher.apply().
    await app.dispatcher.apply(
        "instance", body["id"],
        InstanceResourcesAllocated(
            at=app.clock.now(), actor="engine:run:r1", resource_ids={"droplet_id": "9"},
            provider_size="s-2vcpu-4gb", hourly_price=0.5,
        ),
    )
    shown = (await client.get(f"/api/instances/{body['id']}", headers=headers)).json()
    assert shown["hourly_price"] == 0.5 and "provider_size" not in shown  # a template's internals stay in the config
    assert [i["hourly_price"] for i in (await client.get("/api/instances", headers=headers)).json()["instances"]] == [0.5]


async def test_a_spend_limit_sees_the_admitted_price_of_a_live_instance_until_its_real_price_is_recorded(
    equivalents_app, client
):
    """The race: one instance admitted at 0.6 has not made its droplet yet. A second must be counted against 0.6,
    not against the 0.5 it may turn out to cost, or two requests could together pass a limit one should not."""
    app = equivalents_app
    headers, _ = await _key(app)
    app.instance_limits = InstanceLimits.model_validate({"per_provider": {"fake": {"hourly_spend": 1.15}}})
    first = (await client.post("/api/instances", headers=headers, json=_body(slug="one"))).json()
    refused = await client.post("/api/instances", headers=headers, json=_body(slug="two"))
    assert refused.status_code == 429 and "per_provider.hourly_spend" in refused.json()["detail"]  # 0.6 + 0.6 > 1.15

    await app.dispatcher.apply(
        "instance", first["id"],
        InstanceResourcesAllocated(
            at=app.clock.now(), actor="engine:run:r1", resource_ids={"droplet_id": "9"},
            provider_size="s-2vcpu-4gb", hourly_price=0.5,
        ),
    )
    assert (await client.post("/api/instances", headers=headers, json=_body(slug="two"))).status_code == 201  # 0.5 + 0.6


async def test_the_limit_refuses_a_size_whose_equivalent_alone_would_break_it(equivalents_app, client):
    app = equivalents_app
    headers, _ = await _key(app)
    app.instance_limits = InstanceLimits.model_validate({"per_key": {"hourly_spend": 0.55}})  # 0.5 passes, 0.6 does not
    response = await client.post("/api/instances", headers=headers, json=_body())
    assert response.status_code == 429 and "per_key.hourly_spend" in response.json()["detail"]
    assert await _all(app, "SELECT id FROM instances") == []


async def test_a_key_sees_only_its_own_instances_and_a_wildcard_key_sees_all(app, client):
    alice, _ = await _key(app, "alice")
    bob, _ = await _key(app, "bob")
    admin, _ = await _key(app, "root", permissions=("*",))
    created = (await client.post("/api/instances", headers=alice, json=_body())).json()

    for headers, visible in ((alice, True), (admin, True), (bob, False)):
        listed = [i["id"] for i in (await client.get("/api/instances", headers=headers)).json()["instances"]]
        assert listed == ([created["id"]] if visible else [])
        for by in (created["id"], created["slug"]):
            assert (await client.get(f"/api/instances/{by}", headers=headers)).status_code == (200 if visible else 404)
    assert (await client.post(f"/api/instances/{created['id']}/renew", headers=bob)).status_code == 404
    deleted = await client.delete(f"/api/instances/{created['id']}", headers=bob)
    assert deleted.status_code == 404
    assert (await client.get("/api/instances/absent", headers=alice)).status_code == 404


async def test_the_environment_rule_applies_to_a_wildcard_key(app, client):
    admin, _ = await _key(app, "root", permissions=("*",))
    created = (await client.post("/api/instances", headers=admin, json=_body())).json()
    staging, _ = await _key(app, "stg", environment="staging", permissions=("*",))

    assert (await client.post("/api/instances", headers=staging, json=_body(slug="other"))).status_code == 403
    assert (await client.get("/api/instances", headers=staging)).json()["instances"] == []
    for method, path in (("GET", ""), ("POST", "/renew"), ("DELETE", "")):
        response = await client.request(method, f"/api/instances/{created['id']}{path}", headers=staging)
        assert response.status_code == 403 and "'staging'" in response.json()["detail"], (method, path)
    assert len(await _all(app, "SELECT id FROM instances WHERE status = 'provisioning'")) == 1


async def test_renew_extends_the_lease_and_destroy_begins_destruction(app, client):
    headers, key_id = await _key(app)
    await _insert(app, owner=key_id, status="active", expires_at=NOW + timedelta(seconds=600), lease_seconds=3600)

    renewed = await client.post("/api/instances/box/renew", headers=headers)
    assert renewed.status_code == 200, renewed.text
    assert renewed.json()["expires_at"] == (NOW + timedelta(seconds=3600)).isoformat()
    assert (await client.post("/api/instances/box/renew", headers=headers)).status_code == 409  # no further

    destroyed = await client.delete("/api/instances/box", headers=headers)
    assert (destroyed.status_code, destroyed.json()["status"]) == (202, "destroying")
    assert (await client.post("/api/instances/box/renew", headers=headers)).status_code == 409
    again = await client.delete("/api/instances/box", headers=headers)
    assert again.status_code == 409


@pytest.mark.parametrize("over", [{"status": "failed"}, {"status": "active", "expires_at": NOW}])
async def test_renew_is_409_when_the_instance_cannot_be_renewed(app, client, over):
    headers, key_id = await _key(app)
    await _insert(app, owner=key_id, **over)
    assert (await client.post("/api/instances/box/renew", headers=headers)).status_code == 409


async def test_a_key_without_the_permission_is_403(app, client):
    headers, _ = await _key(app, permissions=("instances:read",))
    assert (await client.post("/api/instances", headers=headers, json=_body())).status_code == 403
    assert (await client.get("/api/instances", headers=headers)).status_code == 200


async def test_the_template_list_shows_configured_providers_and_hides_internals(app, client):
    headers, _ = await _key(app, permissions=("instances:read",))
    response = await client.get("/api/instance-templates", headers=headers)
    assert response.status_code == 200, response.text
    (template,) = response.json()["templates"]  # "remote" is digitalocean, which is not configured here
    assert {k: v for k, v in template.items() if k != "sizes"} == {
        "name": "ubuntu", "provider": "fake", "region": None, "lease_seconds": 3600, "max_lifetime_seconds": 7200,
        "environment": None, "secrets": [], "description": None,
    }
    assert template["sizes"][0] == {"name": "small", "vcpu": 2, "memory_mb": 2048, "disk_gb": None, "hourly_price": 0.5}
    assert not {"image", "entrypoint", "ssh_user", "provider_size"} & (template.keys() | template["sizes"][0].keys())
    assert (await client.get("/api/instance-templates", headers=(await _key(app, "x", permissions=("clusters:read",)))[0])).status_code == 403


async def test_the_audit_lists_state_changes_oldest_first_within_scope(app, client):
    alice, _ = await _key(app, "alice")
    created = (await client.post("/api/instances", headers=alice, json=_body())).json()
    await _insert(app, "i2", "mine", owner=created["owner_key_id"], status="active", expires_at=NOW + timedelta(seconds=600))
    assert (await client.post("/api/instances/mine/renew", headers=alice)).status_code == 200
    destroyed = await client.delete("/api/instances/mine", headers=alice)
    assert destroyed.status_code == 202

    audit = (await client.get("/api/instances/mine/audit", headers=alice)).json()["audit"]
    assert [(a["from_state"], a["to_state"], a["event"]) for a in audit][-1] == (
        "active", "destroying", "InstanceDestroyRequested",
    )
    assert audit[0]["event"] == "InstanceRenewRequested" and {"actor", "reason", "created_at"} <= audit[0].keys()
    first = (await client.get(f"/api/instances/{created['id']}/audit", headers=alice)).json()["audit"]
    assert [(a["from_state"], a["to_state"]) for a in first] == [("new", "provisioning")]

    bob, _ = await _key(app, "bob")
    assert (await client.get(f"/api/instances/{created['id']}/audit", headers=bob)).status_code == 404
    staging, _ = await _key(app, "stg", environment="staging", permissions=("*",))
    response = await client.get(f"/api/instances/{created['id']}/audit", headers=staging)
    assert response.status_code == 403 and "'staging'" in response.json()["detail"]


# --- boot secrets by name (DR-0057 decision 6, DR-0059 decision 4) ------------------------------

_WITH_SECRETS = InstanceTemplate(
    provider="fake", lease_seconds=3600, max_lifetime_seconds=7200, secrets=("GH_TOKEN",), environment="staging", **_BASE
)


async def test_a_request_names_secrets_from_the_template_and_only_the_names_are_kept(app, client):
    app.instance_templates = {**TEMPLATES, "proj": _WITH_SECRETS}
    headers, _ = await _key(app)
    response = await client.post(
        "/api/instances", headers=headers, json=_body(template="proj", environment="staging", secrets=["GH_TOKEN"])
    )
    assert response.status_code == 201, response.text
    assert response.json()["secrets"] == ["GH_TOKEN"]
    async with app.uow() as tx:
        assert app.repos.instances.get(tx, response.json()["id"]).secret_names == ("GH_TOKEN",)


@pytest.mark.parametrize(
    ("over", "needle"),
    [
        ({"secrets": ["OTHER"]}, "does not allow the secrets OTHER"),  # not on the template's list
        ({"secrets": ["GH_TOKEN=ghp_x"]}, "secrets"),  # a value has nowhere to go
        ({"secrets": {"GH_TOKEN": "ghp_x"}}, "secrets"),
        ({"secrets": ["GH_TOKEN", "GH_TOKEN"]}, "twice"),
        ({"environment": "ephemeral", "secrets": []}, "is for environment 'staging'"),  # the image's own project only
    ],
)
async def test_a_secret_request_outside_the_template_is_422(app, client, over, needle):
    app.instance_templates = {**TEMPLATES, "proj": _WITH_SECRETS}
    headers, _ = await _key(app)
    response = await client.post("/api/instances", headers=headers, json=_body(**{"template": "proj", "environment": "staging", **over}))
    assert response.status_code == 422 and needle in response.text, response.text
    assert await _all(app, "SELECT id FROM instances") == []


async def test_a_template_without_secrets_allows_none(app, client):
    headers, _ = await _key(app)
    response = await client.post("/api/instances", headers=headers, json=_body(secrets=["GH_TOKEN"]))
    assert response.status_code == 422 and "does not allow" in response.text


# --- what the requester needs to get in (login, secrets_dir, the guide) ------------------------


async def test_get_tells_the_requester_how_to_log_in_once_there_is_an_address(app, client):
    headers, key_id = await _key(app)
    await _insert(app, "i1", "box", owner=key_id, status="active", address="203.0.113.7",
                  secret_names=("TAILSCALE_AUTHKEY", "GH_TOKEN"))
    await _insert(app, "i2", "plain", owner=key_id, status="active", address="203.0.113.8")
    await _insert(app, "i3", "early", owner=key_id, status="provisioning")
    box = (await client.get("/api/instances/box", headers=headers)).json()
    assert box["login"] == {
        "user": "agent", "address": "203.0.113.7", "command": "ssh agent@203.0.113.7", "tailnet_host": "spi-box",
    }
    assert box["secrets_dir"] == "/run/seedpod/secrets"
    assert (await client.get("/api/instances/plain", headers=headers)).json()["login"]["tailnet_host"] is None
    assert (await client.get("/api/instances/early", headers=headers)).json()["login"] is None  # no address yet


async def test_the_login_user_is_the_templates(app, client):
    app.instance_templates = {"ubuntu": TEMPLATES["ubuntu"].model_copy(update={"login_user": "dev"})}
    headers, key_id = await _key(app)
    await _insert(app, "i1", "box", owner=key_id, status="active", address="203.0.113.7")
    assert (await client.get("/api/instances/box", headers=headers)).json()["login"]["command"] == "ssh dev@203.0.113.7"


async def test_the_guide_is_served_to_any_instances_reader(app, client):
    headers, _ = await _key(app, permissions=("instances:read",))
    body = (await client.get("/api/instance-guide", headers=headers)).json()
    assert "/run/seedpod/secrets" in body["guide"] and "seedpodctl instances create" in body["guide"]
    assert body["version"]
    other, _ = await _key(app, "x", permissions=("clusters:read",))
    assert (await client.get("/api/instance-guide", headers=other)).status_code == 403


async def test_a_template_description_is_listed(app, client):
    app.instance_templates = {"ubuntu": TEMPLATES["ubuntu"].model_copy(update={"description": "for tests"})}
    headers, _ = await _key(app, permissions=("instances:read",))
    (template,) = (await client.get("/api/instance-templates", headers=headers)).json()["templates"]
    assert template["description"] == "for tests"
