"""``GET .../logs/follow`` (DR-0074): who may, what fails before the first byte, and what a follow that ends
sends. ``httpx.ASGITransport`` gives the body only when it is complete, so what needs an open stream is in
``tests/app/test_log_follow_server.py``."""

from __future__ import annotations

import json

import pytest

from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from tests.api.test_clusters import _birth_cluster, _promote_to_active, _set_kubeconfig
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport
from tests.conformance.harness import Fault

_URL = "/api/clusters/c1/pods/default/web-abc123/logs/follow"
_LINE = b"2026-12-22T09:00:00.000000001Z hello\n"


@pytest.fixture
async def cluster(app):
    await _birth_cluster(app, "c1", slug="c1")
    await _promote_to_active(app, "c1")
    await _set_kubeconfig(app, "c1")


def _kubectl(app, *faults: Fault) -> FakeKubectlBackend:
    backend = FakeKubectlBackend(log_lines=[_LINE])
    app.services.clusters._kubectl = KubectlProvider(KubectlConfig(), FakeKubectlTransport(backend, frozenset(faults)))
    return backend


def _frames(text: str) -> list[dict]:
    return [json.loads(part.removeprefix("data: ")) for part in text.split("\n\n") if part]


async def test_the_lines_and_the_end_as_an_event_stream(app, client, auth_headers, cluster):
    backend = _kubectl(app)
    pod = backend.pods[("default", "web-abc123")]
    pod["spec"]["restartPolicy"] = "Never"
    pod["status"]["containerStatuses"][0]["state"] = {"terminated": {"exitCode": 0}}

    response = await client.get(f"{_URL}?container=web&tail_lines=999999", headers=auth_headers)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert _frames(response.text) == [
        {"type": "lines", "lines": [_LINE.decode().rstrip("\n")]},
        {"type": "ended", "reason": "log_ended"},
    ]
    assert backend.call_log[-2][-3:] == ("-f", "--timestamps", "--tail=5000")
    assert app.log_follows.count() == 0 and backend.log_open == 0


async def test_the_time_limit(app, client, auth_headers, cluster):
    backend = _kubectl(app)
    backend.log_hold = True
    app.log_follows.time_limit_seconds = 0.1

    response = await client.get(_URL, headers=auth_headers)

    assert _frames(response.text)[-1] == {"type": "ended", "reason": "time_limit"}
    assert backend.log_open == 0


@pytest.mark.parametrize(
    ("url", "faults", "status", "reason"),
    [
        (_URL.replace("web-abc123", "gone"), (), 400, "exited 1"),
        (_URL, (Fault.UNREACHABLE,), 502, "could not reach"),
        (_URL, (Fault.AUTH,), 502, "authentication failed"),
        (_URL.replace("/c1/", "/none/"), (), 404, "none"),
    ],
)
async def test_what_fails_before_the_first_byte_is_an_http_error(
    app, client, auth_headers, cluster, url, faults, status, reason
):
    backend = _kubectl(app, *faults)

    response = await client.get(url, headers=auth_headers)

    assert response.status_code == status
    assert reason in response.json()["detail"]
    assert app.log_follows.count() == 0 and backend.log_open == 0


async def test_it_takes_the_key_that_the_log_takes(app, client, cluster):
    _kubectl(app)
    keys = app.services.api_keys
    _, other = await keys.create_api_key(username="o", permissions=["events:stream"])
    _, scoped = await keys.create_api_key(username="s", environment="staging", permissions=["clusters:read"])

    assert (await client.get(_URL)).status_code == 401
    assert (await client.get(f"{_URL}?token={other}")).status_code == 401  # no key in a URL
    for key in (other, scoped):
        response = await client.get(_URL, headers={"Authorization": f"Bearer {key}"})
        assert response.status_code == 403


async def test_the_sixth_follow_of_a_key_gets_429_with_the_reason(app, client, auth_headers, cluster):
    _kubectl(app)
    app.log_follows.max_per_key = 0

    response = await client.get(_URL, headers=auth_headers)

    assert response.status_code == 429
    assert "for one key" in response.json()["detail"]


async def test_a_server_that_is_stopping_takes_no_follow(app, client, auth_headers, cluster):
    _kubectl(app)
    await app.log_follows.close()

    response = await client.get(_URL, headers=auth_headers)

    assert response.status_code == 503


async def test_a_stream_that_closes_while_the_container_runs_has_no_end(app, client, auth_headers, cluster):
    _kubectl(app)

    response = await client.get(_URL, headers=auth_headers)

    assert [frame["type"] for frame in _frames(response.text)] == ["lines"]


@pytest.mark.parametrize("suffix", ["", "/logs", "/logs/follow"])
async def test_a_pod_name_that_would_be_an_option_is_refused(app, client, auth_headers, cluster, suffix):
    backend = _kubectl(app)

    response = await client.get(f"/api/clusters/c1/pods/default/-lapp=web{suffix}", headers=auth_headers)

    assert response.status_code == 400
    assert "not a pod name" in response.json()["detail"]
    assert backend.call_log == []
