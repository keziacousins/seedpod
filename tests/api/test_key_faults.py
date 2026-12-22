"""``/api/keys``, ``/api/secrets`` and the event stream: what they refuse, and what a revoked key can still do
(DR-0069). The real app over ``httpx.ASGITransport``, as in ``test_features.py``."""

from __future__ import annotations

import asyncio
from datetime import timedelta

import pytest

from seedpod.api.permissions import AVAILABLE_PERMISSIONS
from tests.api.test_events_sse import _stream, _wait_for_subscribers


async def _mint(app, **changes) -> tuple[int, str]:
    row, plaintext = await app.services.api_keys.create_api_key(
        **{"username": "other", "environment": "all", "permissions": ["*"], **changes}
    )
    return row.id, plaintext


async def _own_id(client, headers) -> int:
    return next(k["id"] for k in (await client.get("/api/keys", headers=headers)).json()["keys"]
                if k["username"] == "test-user")


# --- the last admin key ---


async def test_the_last_usable_admin_key_cannot_be_revoked(app, client, auth_headers):
    """An expired, a revoked and a scoped `*` key are not a way back, so they do not count."""
    own = await _own_id(client, auth_headers)
    await _mint(app, environment="staging")
    await _mint(app, permissions=["secrets:*"])
    expired, _ = await _mint(app)
    await app.services.api_keys.update(expired, expires_at=app.clock.now() - timedelta(hours=1))
    revoked, _ = await _mint(app)
    gone = await client.delete(f"/api/keys/{revoked}", headers=auth_headers)
    assert gone.status_code == 200

    refused = await client.delete(f"/api/keys/{own}", headers=auth_headers)

    assert refused.status_code == 409, refused.text
    assert "last" in refused.json()["detail"]
    assert (await client.get("/api/keys", headers=auth_headers)).status_code == 200


async def test_an_admin_key_can_be_revoked_when_another_is_usable(app, client, auth_headers):
    own = await _own_id(client, auth_headers)
    _, other = await _mint(app)
    gone = await client.delete(f"/api/keys/{own}", headers=auth_headers)
    assert gone.status_code == 200
    assert (await client.get("/api/keys", headers={"Authorization": f"Bearer {other}"})).status_code == 200


async def test_the_last_usable_admin_key_cannot_be_made_to_expire_now(app, client, auth_headers):
    own = await _own_id(client, auth_headers)
    now = app.clock.now()
    passed = await client.patch(
        f"/api/keys/{own}", headers=auth_headers,
        json={"description": "x", "expires_at": (now - timedelta(minutes=1)).isoformat()},
    )
    assert passed.status_code == 409, passed.text
    row = (await client.get(f"/api/keys/{own}", headers=auth_headers)).json()
    assert row["expires_at"] is None and row["description"] is None  # nothing of the change was kept

    later = await client.patch(
        f"/api/keys/{own}", headers=auth_headers, json={"expires_at": (now + timedelta(days=1)).isoformat()}
    )
    assert later.status_code == 200


# --- requests that were a 500, or were accepted ---


@pytest.mark.parametrize(
    "expires_at", ["2027-01-01T00:00:00", "0001-01-01T00:00:00+14:00", "9999-12-31T23:59:59-12:00"]
)
async def test_an_expiry_the_server_cannot_store_is_422(app, client, auth_headers, expires_at):
    key_id, _ = await _mint(app)
    response = await client.patch(f"/api/keys/{key_id}", headers=auth_headers, json={"expires_at": expires_at})
    assert response.status_code == 422, response.text


@pytest.mark.parametrize("hours", ["1e300", "1e9", "-1", "0", "NaN", "1e999"])
async def test_an_expiry_out_of_range_is_422(client, auth_headers, hours):
    """0 made a key that never expires."""
    response = await client.post(
        "/api/keys", headers=auth_headers,
        content=f'{{"username": "ci", "permissions": ["clusters:read"], "expires_hours": {hours}}}',
    )
    assert response.status_code == 422, response.text


@pytest.mark.parametrize("key_id", ["99999999999999999999999", "-1"])
async def test_an_impossible_key_id_is_422(client, auth_headers, key_id):
    url = f"/api/keys/{key_id}"
    assert (await client.get(url, headers=auth_headers)).status_code == 422
    assert (await client.patch(url, headers=auth_headers, json={"description": "x"})).status_code == 422
    gone = await client.delete(url, headers=auth_headers)
    assert gone.status_code == 422


@pytest.mark.parametrize(
    "change", [{"username": ""}, {"username": "  "}, {"permissions": ["clusters:read", "clusters:raed"]}]
)
async def test_a_key_without_a_name_or_with_an_unknown_permission_is_422(client, auth_headers, change):
    before = len((await client.get("/api/keys", headers=auth_headers)).json()["keys"])
    response = await client.post(
        "/api/keys", headers=auth_headers, json={"username": "ci", "permissions": ["clusters:read"], **change}
    )
    assert response.status_code == 422, response.text
    assert len((await client.get("/api/keys", headers=auth_headers)).json()["keys"]) == before


async def test_every_permission_of_the_catalog_is_accepted(client, auth_headers):
    response = await client.post(
        "/api/keys", headers=auth_headers, json={"username": " ci ", "permissions": list(AVAILABLE_PERMISSIONS)}
    )
    assert response.status_code == 201, response.text
    assert response.json()["username"] == "ci"


# --- secrets ---


async def test_secrets_read_is_described_as_what_it_allows(app, client, auth_headers):
    await client.post(
        "/api/secrets", headers=auth_headers, json={"environment": "staging", "key_name": "db", "value": "made-up"}
    )
    _, plaintext = await _mint(app, permissions=["secrets:read"])
    revealed = await client.get("/api/secrets/staging/db/reveal", headers={"Authorization": f"Bearer {plaintext}"})
    assert revealed.json()["value"] == "made-up"
    words = (await client.get("/api/permissions", headers=auth_headers)).json()["permissions"]["secrets:read"]
    assert "metadata only" not in words and "values" in words


@pytest.mark.parametrize("name", ["a/b", "a/reveal", "/a", "a/"])
async def test_a_secret_with_a_slash_in_its_name_can_be_shown_and_deleted(client, auth_headers, name):
    made = await client.post(
        "/api/secrets", headers=auth_headers, json={"environment": "staging", "key_name": name, "value": "made-up"}
    )
    assert made.status_code == 201
    url = f"/api/secrets/staging/{name.replace('/', '%2F')}"
    revealed = await client.get(f"{url}/reveal", headers=auth_headers)
    assert revealed.status_code == 200, revealed.text
    assert revealed.json() == {"environment": "staging", "key_name": name, "value": "made-up"}
    gone = await client.delete(url, headers=auth_headers)
    assert gone.status_code == 200
    assert (await client.get("/api/secrets?environment=staging", headers=auth_headers)).json()["secrets"] == []


# --- the event stream ---


@pytest.mark.parametrize("how", ["revoked", "expired"])
async def test_a_stream_ends_when_its_key_stops_working(app, client, auth_headers, how):
    """The hub is not closed here: the end of the stream is the revocation's own doing."""
    key_id, plaintext = await _mint(app, permissions=["events:stream"])
    task = _stream(client, plaintext)
    try:
        await _wait_for_subscribers(app, 1)
        app.hub.broadcast("cluster_state_changed", {"cluster_id": "before"})
        await asyncio.sleep(0.1)
        if how == "revoked":
            gone = await client.delete(f"/api/keys/{key_id}", headers=auth_headers)
            assert gone.status_code == 200
        else:
            await app.services.api_keys.update(key_id, expires_at=app.clock.now() - timedelta(seconds=1))
        app.hub.broadcast("cluster_state_changed", {"cluster_id": "after"})

        _, envelopes = await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
    finally:
        await app.hub.close(grace_period=0)
        await task
    assert [e["data"]["cluster_id"] for e in envelopes] == ["before"]
    assert app.hub.subscriber_count() == 0
