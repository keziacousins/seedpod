"""Presets and the registry: held tags, what a deploy that cannot work leaves behind, and what is refused (DR-0067).
The real app over ``httpx.ASGITransport``, as in ``test_features.py``."""

from __future__ import annotations

import httpx
import pytest

from tests.conformance.harness import Fault
from tests.conftest import make_auth_headers, make_client
from tests.services.fake_ghcr import FakeGhcrBackend, FakeGhcrTransport


async def _preset(client, headers, **changes) -> str:
    made = await client.post(
        "/api/presets", headers=headers, json={"name": "p1", "profile_name": "needs-registry", **changes}
    )
    assert made.status_code == 201, made.text
    return made.json()["id"]


async def _images(app, deployment_id: str) -> dict[str, str]:
    return dict((await app.services.deployments.get(deployment_id)).resolved_images)


# --- held tags ---


async def test_a_held_tag_gets_the_same_address_as_a_branch_image(make_app):
    """`needs-registry` has one service, with the repository `downstream-service`."""
    backend = FakeGhcrBackend()
    backend.add_version("downstream-service", digest="sha256:aaa", tags=["main-abc1234"])
    app = await make_app(
        github_token="made-up", github_organization="example-org",
        http_transport=httpx.AsyncClient(transport=FakeGhcrTransport(backend)),
    )
    headers = await make_auth_headers(app)
    async with make_client(app) as client:
        preset = await _preset(client, headers)
        branch = await client.post(f"/api/presets/{preset}/deploy", headers=headers, json={})
        held = await client.post(
            f"/api/presets/{preset}/deploy", headers=headers,
            json={"branch": "other", "service_overrides": {"downstream-service": {"tag": "main-abc1234"}}},
        )
    assert await _images(app, branch.json()["deployment_id"]) == {
        "downstream-service": "ghcr.io/example-org/downstream-service:main-abc1234"
    }
    assert await _images(app, held.json()["deployment_id"]) == await _images(app, branch.json()["deployment_id"])


async def test_a_held_tag_needs_no_token_only_the_organisation(app, client, auth_headers):
    """The organisation comes from `config/org.yml` here."""
    preset = await _preset(client, auth_headers, service_overrides={"downstream-service": {"tag": "v1"}})
    result = (await client.post(f"/api/presets/{preset}/deploy", headers=auth_headers, json={})).json()
    assert await _images(app, result["deployment_id"]) == {
        "downstream-service": "ghcr.io/exampleco/downstream-service:v1"
    }


# --- a deploy that cannot work ---


async def test_a_deploy_with_a_missing_image_creates_no_cluster(app, client, auth_headers):
    preset = await _preset(client, auth_headers)
    response = await client.post(f"/api/presets/{preset}/deploy", headers=auth_headers, json={})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "manifest_resolution_failed"
    assert body["cluster_id"] is None
    assert "downstream-service" in body["message"]  # the only place that says why
    assert (await client.get("/api/clusters?show_destroyed=true", headers=auth_headers)).json()["clusters"] == []
    assert (await client.get("/api/deployments", headers=auth_headers)).json()["deployments"] == []


# --- what is refused ---


@pytest.mark.parametrize("hours", [-1, 10**30, 8761])
async def test_a_default_ttl_out_of_range_is_422(client, auth_headers, hours):
    body = {"name": "p2", "profile_name": "infrastructure-only", "default_ttl_hours": hours}
    answer = await client.post("/api/presets", headers=auth_headers, json=body)
    assert answer.status_code == 422
    preset = await _preset(client, auth_headers)
    url = f"/api/presets/{preset}"
    answer = await client.put(url, headers=auth_headers, json={"default_ttl_hours": hours})
    assert answer.status_code == 422
    answer = await client.post(f"{url}/deploy", headers=auth_headers, json={"ttl_hours": hours})
    assert answer.status_code == 422


async def test_a_default_ttl_of_zero_still_clears_it(client, auth_headers):
    """`null` means "no change" in a PUT, so the UI sends 0 for an emptied field."""
    preset = await _preset(client, auth_headers, default_ttl_hours=4)
    cleared = await client.put(f"/api/presets/{preset}", headers=auth_headers, json={"default_ttl_hours": 0})
    assert cleared.status_code == 200, cleared.text
    assert not cleared.json()["default_ttl_hours"]


@pytest.mark.parametrize("name", ["", "  ", "x" * 101])
async def test_a_preset_cannot_lose_its_name(client, auth_headers, name):
    preset = await _preset(client, auth_headers)
    response = await client.put(f"/api/presets/{preset}", headers=auth_headers, json={"name": name})
    assert response.status_code == 422, response.text
    made = await client.post(
        "/api/presets", headers=auth_headers, json={"name": name, "profile_name": "infrastructure-only"}
    )
    assert made.status_code == 422, made.text


# --- the registry ---


@pytest.mark.parametrize("fault", [Fault.AUTH, Fault.RATE_LIMIT, Fault.TRANSIENT_ONCE, Fault.UNREACHABLE])
async def test_a_registry_that_fails_is_502_with_its_reason(make_app, fault):
    """401, 403, 503 and no answer. Not passed on as they are: a 401 would log the person out of the UI."""
    transport = httpx.AsyncClient(transport=FakeGhcrTransport(FakeGhcrBackend(), frozenset({fault})))
    app = await make_app(github_token="made-up", github_organization="example-org", http_transport=transport)
    headers = await make_auth_headers(app)
    async with make_client(app) as client:
        response = await client.get("/api/registry/tags/web", headers=headers)
    assert response.status_code == 502, response.text
    assert "ghcr.list_tags" in response.json()["detail"]
