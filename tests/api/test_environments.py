"""``GET /api/environments`` (DR-0059 decision 5): the names a form offers, within the key's scope."""

from __future__ import annotations


async def _headers(app, environment="all"):
    _, plaintext = await app.services.api_keys.create_api_key(
        username=f"u-{environment}", environment=environment, permissions=["secrets:read"]
    )
    return {"Authorization": f"Bearer {plaintext}"}


async def test_an_all_key_sees_every_environment_with_its_key_class(app, client):
    response = await client.get("/api/environments", headers=await _headers(app))
    assert response.status_code == 200, response.text
    envs = {e["name"]: e["key_class"] for e in response.json()["environments"]}
    assert envs["production"] == "PROD" and envs["ephemeral"] == "DEV"
    assert list(envs)[:5] == ["local", "development", "ephemeral", "staging", "production"]


async def test_a_scoped_key_sees_only_its_own(app, client):
    response = await client.get("/api/environments", headers=await _headers(app, "staging"))
    assert [e["name"] for e in response.json()["environments"]] == ["staging"]


async def test_no_key_is_401(client):
    assert (await client.get("/api/environments")).status_code == 401
