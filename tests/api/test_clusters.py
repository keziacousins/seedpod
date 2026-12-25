"""``seedpod/api/routers/clusters.py`` -- router-level tests. Real ``build_app()``
over ``httpx.ASGITransport`` (``tests/conftest.py``'s ``app``/``client``/
``auth_headers`` fixtures), no Mock/patch anywhere (CLAUDE.md).

Provider-plane fixtures (pods/pod-details/logs/events) swap ``ClusterService``'s
real ``kubectl_provider`` for one built from ``tests/conformance/fake_kubectl.py``'s
``FakeKubectlTransport`` -- a real, fully-typed ``SubprocessRunner`` implementation
(the exact seam ``KubectlProvider`` is constructed against in production, per that
module's own docstring), never ``Mock``/``patch``. This mirrors
``tests/app/test_services_cluster.py``'s own module docstring: "Provider-plane
reads (pods/logs/events) need a real kubectl binary and are exercised at the
conformance/api layer, not here" -- THIS is that api layer. Swapping the private
``ClusterService._kubectl`` attribute post-construction is plain object
substitution (a real, typed provider instance), not a mock framework; there is no
dedicated ``build_app`` test seam for the kubectl transport (only providers/clock/
id_gen/http_transport, per ``tests/conftest.py``'s own docstring), so this is the
only way to exercise these reads against a controlled backend instead of a real
cluster.
"""

from __future__ import annotations

import asyncio
import dataclasses
import time
from datetime import timedelta

from sqlalchemy import text

from seedpod.core.events import (
    CreateRequested,
    Discovered,
    DiscoveredInfo,
    HealthCheckFailed,
    ProvisionFailed,
    ProvisionSucceeded,
)
from seedpod.core.records import ClusterRecord, ClusterState, Origin
from seedpod.data.repositories import ClusterRow, DeploymentAuditRepository, DeploymentAuditRow
from seedpod.providers.kubectl import KubectlConfig, KubectlProvider
from tests.conformance.fake_kubectl import FakeKubectlBackend, FakeKubectlTransport
from tests.conformance.harness import Fault
from tests.conformance.kubectl_harness import FAKE_KUBECONFIG

# tests/conformance/fake_kubectl.py's _default_pods() key -- the one pod every
# fresh FakeKubectlBackend is seeded with.
_SEEDED_POD = "web-abc123"
_NAMESPACE = "default"


# ---------------------------------------------------------------------------
# Birth helpers -- direct dispatcher.apply(), mirroring tests/app/
# test_services_cluster.py's own `_birth_row`/`_birth_cluster` pattern, so tests
# here can control cluster state/origin precisely without going through the full
# version-update flow every time.
# ---------------------------------------------------------------------------


def _birth_row(cluster_id: str, *, slug: str, environment: str, now, expires_at=None, dns_hostname=None) -> ClusterRow:
    return ClusterRow(
        id=cluster_id, name=cluster_id, slug=slug, origin=Origin.MANAGED, environment=environment,
        repository="exampleco-core", branch="feature/x", status="new", pre_destroy_state=None, version=0,
        provider="fake", provider_config={"deployment_profile": "infrastructure-only"}, provider_resources={},
        dns_hostname=dns_hostname, dns_zone=None, dns_record_id=None, public_ip=None, node_count=1, encrypted_kubeconfig=None,
        kubeconfig_key_class=None, kubeconfig_ref=None, cost_per_hour=0.0, total_cost=0.0,
        consecutive_health_failures=0, failure_reason=None, last_reconciled_at=None,
        created_at=now, updated_at=now, expires_at=expires_at,
    )


async def _birth_cluster(
    app, cluster_id: str, *, slug: str, environment: str = "ephemeral", ttl_hours: float | None = None,
    dns_hostname: str | None = None, actor: str = "api:test-user",
) -> None:
    now = app.clock.now()
    expires_at = now + timedelta(hours=ttl_hours) if ttl_hours else None
    row = _birth_row(cluster_id, slug=slug, environment=environment, now=now, expires_at=expires_at, dns_hostname=dns_hostname)
    await app.dispatcher.apply("cluster", cluster_id, CreateRequested(at=now, actor=actor), record=row)


async def _birth_discovered_cluster(app, cluster_id: str, *, slug: str, environment: str = "ephemeral") -> None:
    now = app.clock.now()
    row = _birth_row(cluster_id, slug=slug, environment=environment, now=now)
    await app.dispatcher.apply(
        "cluster", cluster_id,
        Discovered(at=now, actor="reconciler", observed=DiscoveredInfo(provider="fake")),
        record=row,
    )


async def _promote_to_active(app, cluster_id: str) -> None:
    await app.dispatcher.apply(
        "cluster", cluster_id,
        ProvisionSucceeded(at=app.clock.now(), actor="engine:run:r1", public_ip="1.2.3.4", kubeconfig_ref="ref"),
    )


async def _set_kubeconfig(app, cluster_id: str, *, environment: str = "ephemeral") -> None:
    """Stamp a decryptable ``encrypted_kubeconfig``/``kubeconfig_key_class`` --
    there is no Dispatcher-mediated write path for this yet (module docstring of
    ``seedpod/app/services/cluster_service.py`` names ``kubeconfig_ref`` as the
    only kubeconfig-adjacent field the machine persists), so this is a direct,
    real-crypto SQL write, matching v1's own ``Cluster.set_kubeconfig`` shape."""
    key_class = app.crypto.key_class_for_environment(environment)
    encrypted = app.crypto.encrypt(FAKE_KUBECONFIG, key_class)
    async with app.uow() as tx:
        tx.execute(
            text("UPDATE clusters SET encrypted_kubeconfig = :enc, kubeconfig_key_class = :kc WHERE id = :id"),
            {"enc": encrypted, "kc": key_class, "id": cluster_id},
        )


def _install_fake_kubectl(app, *, backend: FakeKubectlBackend | None = None, transport=None) -> FakeKubectlBackend:
    backend = backend or FakeKubectlBackend()
    app.services.clusters._kubectl = KubectlProvider(
        KubectlConfig(), transport or FakeKubectlTransport(backend, frozenset())
    )
    return backend


# ---------------------------------------------------------------------------
# GET /api/clusters -- envelope + filters
# ---------------------------------------------------------------------------


async def test_list_envelope_and_default_filter_hides_terminal(app, client, auth_headers):
    await _birth_cluster(app, "c-active", slug="c-active-slug")
    await _promote_to_active(app, "c-active")

    await _birth_cluster(app, "c-destroyed", slug="c-destroyed-slug")
    async with app.uow() as tx:
        app.repos.clusters.persist(
            tx,
            ClusterRecord(
                id="c-destroyed", name="c-destroyed", state=ClusterState.DESTROYED, version=1,
                provider="fake", environment="ephemeral", origin=Origin.MANAGED,
            ),
            expected_version=1, clock=app.clock,
        )

    response = await client.get("/api/clusters", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert "clusters" in body
    ids = {c["id"] for c in body["clusters"]}
    assert ids == {"c-active"}


async def test_list_show_destroyed_and_status_filters(app, client, auth_headers):
    await _birth_cluster(app, "c-active", slug="c-active-slug")
    await _promote_to_active(app, "c-active")
    await _birth_cluster(app, "c-provisioning", slug="c-provisioning-slug")

    await _birth_cluster(app, "c-destroyed", slug="c-destroyed-slug")
    async with app.uow() as tx:
        app.repos.clusters.persist(
            tx,
            ClusterRecord(
                id="c-destroyed", name="c-destroyed", state=ClusterState.DESTROYED, version=1,
                provider="fake", environment="ephemeral", origin=Origin.MANAGED,
            ),
            expected_version=1, clock=app.clock,
        )

    response = await client.get("/api/clusters?show_destroyed=true", headers=auth_headers)
    ids = {c["id"] for c in response.json()["clusters"]}
    assert ids == {"c-active", "c-provisioning", "c-destroyed"}

    response = await client.get("/api/clusters?status=active", headers=auth_headers)
    ids = {c["id"] for c in response.json()["clusters"]}
    assert ids == {"c-active"}


async def test_list_default_hide_set_matches_dr_0019_exactly(app, client, auth_headers):
    """DR-0019: default hide-set is EXACTLY {destroyed, zombie, unmanaged} -- not
    core.records.TERMINAL_STATES ({destroyed, failed}). FAILED/DESTROY_FAILED must
    stay visible by default (operators need failures visible for attention/
    rehabilitation); ZOMBIE/UNMANAGED must stay hidden by default."""

    async def _birth_with_state(cluster_id: str, state: ClusterState) -> None:
        await _birth_cluster(app, cluster_id, slug=f"{cluster_id}-slug")
        async with app.uow() as tx:
            app.repos.clusters.persist(
                tx,
                ClusterRecord(
                    id=cluster_id, name=cluster_id, state=state, version=1,
                    provider="fake", environment="ephemeral", origin=Origin.MANAGED,
                ),
                expected_version=1, clock=app.clock,
            )

    await _birth_cluster(app, "c-active", slug="c-active-slug")
    await _promote_to_active(app, "c-active")
    await _birth_with_state("c-failed", ClusterState.FAILED)
    await _birth_with_state("c-destroy-failed", ClusterState.DESTROY_FAILED)
    await _birth_with_state("c-destroy-scheduled", ClusterState.DESTROY_SCHEDULED)
    await _birth_with_state("c-destroying", ClusterState.DESTROYING)
    await _birth_with_state("c-destroyed", ClusterState.DESTROYED)
    await _birth_with_state("c-zombie", ClusterState.ZOMBIE)
    await _birth_with_state("c-unmanaged", ClusterState.UNMANAGED)

    response = await client.get("/api/clusters", headers=auth_headers)
    ids = {c["id"] for c in response.json()["clusters"]}
    assert ids == {
        "c-active", "c-failed", "c-destroy-failed", "c-destroy-scheduled", "c-destroying",
    }

    response = await client.get("/api/clusters?show_destroyed=true", headers=auth_headers)
    ids = {c["id"] for c in response.json()["clusters"]}
    assert ids == {
        "c-active", "c-failed", "c-destroy-failed", "c-destroy-scheduled", "c-destroying",
        "c-destroyed", "c-zombie", "c-unmanaged",
    }


# ---------------------------------------------------------------------------
# GET /api/clusters/{id} -- origin + derived fields
# ---------------------------------------------------------------------------


async def test_get_cluster_detail_shape_and_id_or_slug_lookup(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug", dns_hostname="c1.example.com")

    response = await client.get("/api/clusters/c1", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["id"] == "c1"
    assert body["origin"] == "managed"
    assert body["environment"] == "ephemeral"
    assert body["cluster_url"] == "https://c1.example.com"
    assert body["reconciliation_stale"] is False
    assert body["last_reconciled_at"] is None
    assert body["provider_config"]["deployment_profile"] == "infrastructure-only"
    assert "status" in body and body["status"] not in ("creating", "deploying")

    by_slug = await client.get("/api/clusters/c1-slug", headers=auth_headers)
    assert by_slug.status_code == 200
    assert by_slug.json()["id"] == "c1"


async def _record_resolved_hostname(app, cluster_id: str, hostname: str | None, *, audit_id: str = "audit-1") -> None:
    """Insert the deployment audit a deploy would have written, with ``hostname`` as
    the ``cluster_hostname`` the profile resolved (DR-0047)."""
    row = DeploymentAuditRow(
        id=audit_id, deployment_id=None, cluster_id=cluster_id, environment="ephemeral",
        triggering_repo="preset:web", triggering_branch="main", triggering_image="ghcr.io/org/web:sha",
        commit_sha=None, deployment_profile_name="web-nodns", resolution_strategy="latest",
        registry_queries=[], resolved_images={}, resolved_config={"cluster_hostname": hostname} if hostname else {},
        resolved_manifests="", resolved_secrets={}, key_class="DEV", template_files_used=[],
        created_at=app.clock.now(),
    )
    async with app.uow() as tx:
        DeploymentAuditRepository(app.crypto).insert(tx, row)


async def test_dns_record_cluster_reports_its_hostname_and_source(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug", dns_hostname="c1.example.com")
    # A profile-resolved name must not replace the DNS record seedpod owns.
    await _record_resolved_hostname(app, "c1", "c1-slug.tailnet.ts.net")

    body = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert body["dns_hostname"] == "c1.example.com"
    assert body["hostname"] == "c1.example.com"
    assert body["hostname_source"] == "dns_record"
    assert body["cluster_url"] == "https://c1.example.com"


async def test_cluster_without_dns_record_reports_the_profile_resolved_hostname(app, client, auth_headers):
    # DR-0047. `dns.enabled: false` plus a `custom` hostname pattern: the name is in
    # the deployment audit, and before this DR the API and the SPA showed nothing.
    await _birth_cluster(app, "c1", slug="preset-web-c1")
    await _record_resolved_hostname(app, "c1", "preset-web-c1.tailnet.ts.net")

    body = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert body["dns_hostname"] is None  # still "no DNS record owned by seedpod"
    assert body["hostname"] == "preset-web-c1.tailnet.ts.net"
    assert body["hostname_source"] == "profile"
    assert body["cluster_url"] == "https://preset-web-c1.tailnet.ts.net"

    listed = (await client.get("/api/clusters", headers=auth_headers)).json()["clusters"]
    assert [(c["id"], c["hostname"], c["hostname_source"]) for c in listed] == [
        ("c1", "preset-web-c1.tailnet.ts.net", "profile")
    ]


async def test_provider_host_ip_is_not_reported_as_a_hostname(app, client, auth_headers):
    # `hostname.strategy: provider_host` on tart or DigitalOcean resolves to an IP.
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _record_resolved_hostname(app, "c1", "192.168.65.49")

    body = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert body["hostname"] is None
    assert body["hostname_source"] is None
    assert body["cluster_url"] is None


async def test_cluster_with_no_deployment_reports_no_hostname(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")

    body = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert (body["hostname"], body["hostname_source"], body["cluster_url"]) == (None, None, None)


async def test_reconciliation_stale_flips_after_threshold(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")
    async with app.uow() as tx:
        app.repos.clusters.set_last_reconciled_at(tx, ["c1"], clock=app.clock)

    fresh = await client.get("/api/clusters/c1", headers=auth_headers)
    assert fresh.json()["reconciliation_stale"] is False

    app.clock.advance(timedelta(minutes=31))
    stale = await client.get("/api/clusters/c1", headers=auth_headers)
    assert stale.json()["reconciliation_stale"] is True
    assert stale.json()["last_reconciled_at"] is not None


async def test_health_stale_flips_after_threshold_for_an_active_cluster(app, client, auth_headers):
    """DR-0050: the health monitor skips a tick it cannot decide and says so only in the
    log. The age of ``last_healthy_at`` is how the API says it."""
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _promote_to_active(app, "c1")

    never = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert never["last_healthy_at"] is None
    assert never["health_stale"] is False  # never confirmed is unknown, not stale

    async with app.uow() as tx:
        app.repos.clusters.set_last_healthy_at(tx, "c1", clock=app.clock)
    confirmed_at = app.clock.now().isoformat()
    fresh = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert fresh["last_healthy_at"] == confirmed_at
    assert fresh["health_stale"] is False

    app.clock.advance(timedelta(minutes=6))
    stale = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert stale["health_stale"] is True
    assert stale["last_healthy_at"] == confirmed_at
    listed = (await client.get("/api/clusters", headers=auth_headers)).json()["clusters"]
    assert [c["health_stale"] for c in listed if c["id"] == "c1"] == [True]


async def test_health_stale_is_only_for_active_clusters(app, client, auth_headers):
    """The monitor probes ACTIVE clusters and nothing else. For a failed cluster the
    timestamp is history: when it was last seen well, not a missed check."""
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _promote_to_active(app, "c1")
    async with app.uow() as tx:
        app.repos.clusters.set_last_healthy_at(tx, "c1", clock=app.clock)
    await _fail_by_health_check(app, "c1")

    app.clock.advance(timedelta(hours=2))
    detail = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert detail["status"] == "failed"
    assert detail["last_healthy_at"] is not None
    assert detail["health_stale"] is False


async def test_get_unknown_cluster_is_404(client, auth_headers):
    response = await client.get("/api/clusters/does-not-exist", headers=auth_headers)
    assert response.status_code == 404


# ---------------------------------------------------------------------------
# DELETE /api/clusters/{id} -- the discovered-origin force gate
# ---------------------------------------------------------------------------


async def test_discovered_cluster_requires_force_to_destroy(app, client, auth_headers):
    await _birth_discovered_cluster(app, "c-disc", slug="c-disc-slug")

    rehab = await client.post("/api/clusters/c-disc/rehabilitate", headers=auth_headers)
    assert rehab.status_code == 200
    assert rehab.json()["status"] == "active"
    assert (await client.get("/api/clusters/c-disc", headers=auth_headers)).json()["origin"] == "discovered"

    denied = await client.delete("/api/clusters/c-disc", headers=auth_headers)
    assert denied.status_code == 409

    allowed = await client.delete("/api/clusters/c-disc?force=true", headers=auth_headers)
    assert allowed.status_code == 200
    assert allowed.json()["status"] == "destroy-scheduled"


async def test_managed_cluster_destroys_without_force(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _promote_to_active(app, "c1")

    response = await client.delete("/api/clusters/c1", headers=auth_headers)
    assert response.status_code == 200
    assert response.json()["status"] == "destroy-scheduled"


# ---------------------------------------------------------------------------
# DELETE /api/clusters/{id} -- DR-0018's production-destroy force gate: a
# SEPARATE, additional guard from the discovered-origin gate above -- a managed
# cluster with environment == "production" also requires force=true, else 400
# (PermanentError(INVALID_INPUT) from ClusterService.destroy).
# ---------------------------------------------------------------------------


async def test_production_managed_cluster_requires_force_to_destroy(app, client, auth_headers):
    await _birth_cluster(app, "c-prod", slug="c-prod-slug", environment="production")
    await _promote_to_active(app, "c-prod")

    denied = await client.delete("/api/clusters/c-prod", headers=auth_headers)
    assert denied.status_code == 400

    # cluster is untouched -- still active, no destroy scheduled.
    still_active = await client.get("/api/clusters/c-prod", headers=auth_headers)
    assert still_active.json()["status"] == "active"

    allowed = await client.delete("/api/clusters/c-prod?force=true", headers=auth_headers)
    assert allowed.status_code == 200
    assert allowed.json()["status"] == "destroy-scheduled"


async def test_destroy_snapshot_before_destroy_is_fail_open_not_501(app, client, auth_headers):
    """DR-0020, FINAL state (api-features REPLACES api-clusters' interim 501 --
    ``tests/api/test_features.py`` covers the real snapshot-taken-then-destroy
    and fail-open-on-failure cases in detail; this pins the router-level
    contract that survived the swap): ``snapshot_before_destroy=true`` no
    longer 501s -- the real ``SnapshotService`` collaborator is wired by
    ``seedpod/app/factory.py``, and its own pre-destroy attempt is fail-open
    (this cluster has no deployment row to derive a profile from, so the
    snapshot attempt itself fails internally -- but destroy proceeds anyway,
    exactly the fail-open contract DR-0020 requires)."""
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _promote_to_active(app, "c1")

    response = await client.delete("/api/clusters/c1?snapshot_before_destroy=true", headers=auth_headers)
    assert response.status_code == 200
    assert response.json()["status"] == "destroy-scheduled"


async def test_destroy_without_snapshot_before_destroy_takes_no_snapshot(app, client, auth_headers):
    await _birth_cluster(app, "c2", slug="c2-slug")
    await _promote_to_active(app, "c2")

    response = await client.delete("/api/clusters/c2", headers=auth_headers)
    assert response.status_code == 200
    assert response.json()["status"] == "destroy-scheduled"

    snapshots = await client.get("/api/snapshots", headers=auth_headers)
    assert snapshots.json()["snapshots"] == []


async def test_destroy_unknown_cluster_is_404(client, auth_headers):
    response = await client.delete("/api/clusters/does-not-exist", headers=auth_headers)
    assert response.status_code == 404


# ---------------------------------------------------------------------------
# POST /extend, POST /rehabilitate
# ---------------------------------------------------------------------------


async def test_extend_bumps_expires_at(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug", ttl_hours=2)
    before = (await client.get("/api/clusters/c1", headers=auth_headers)).json()["expires_at"]

    response = await client.post("/api/clusters/c1/extend", headers=auth_headers, json={"ttl_hours": 3})
    assert response.status_code == 200
    after = response.json()["expires_at"]
    assert after > before


async def test_extend_unknown_cluster_is_404(client, auth_headers):
    response = await client.post("/api/clusters/does-not-exist/extend", headers=auth_headers, json={"ttl_hours": 1})
    assert response.status_code == 404


async def test_extend_without_ttl_is_400(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug", ttl_hours=None)
    response = await client.post("/api/clusters/c1/extend", headers=auth_headers, json={"ttl_hours": 1})
    assert response.status_code == 400


async def test_rehabilitate_unknown_cluster_is_404(client, auth_headers):
    response = await client.post("/api/clusters/does-not-exist/rehabilitate", headers=auth_headers)
    assert response.status_code == 404


# DR-0049: FAILED -> ACTIVE, for a cluster the health monitor failed in error.


async def _fail_by_health_check(app, cluster_id: str) -> None:
    await app.dispatcher.apply(
        "cluster", cluster_id,
        HealthCheckFailed(at=app.clock.now(), actor="health", reason="kubectl connectivity lost (permanent): boom"),
    )


async def test_rehabilitate_failed_cluster_that_answers_returns_to_active(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug", ttl_hours=24)
    await _promote_to_active(app, "c1")
    await _set_kubeconfig(app, "c1")
    await _fail_by_health_check(app, "c1")
    backend = _install_fake_kubectl(app)

    response = await client.post("/api/clusters/c1/rehabilitate", headers=auth_headers)

    assert response.status_code == 200
    assert response.json() == {"cluster_id": "c1", "status": "active"}
    assert ("kubectl", "cluster-info", "--request-timeout=10s") in backend.call_log  # it was asked first
    detail = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert detail["status"] == "active"
    assert detail["failure_reason"] is None


async def test_rehabilitate_failed_cluster_that_cannot_be_reached_is_502_and_stays_failed(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _promote_to_active(app, "c1")
    await _set_kubeconfig(app, "c1")
    await _fail_by_health_check(app, "c1")
    backend = FakeKubectlBackend()
    _install_fake_kubectl(app, backend=backend, transport=FakeKubectlTransport(backend, frozenset({Fault.UNREACHABLE})))

    response = await client.post("/api/clusters/c1/rehabilitate", headers=auth_headers)

    assert response.status_code == 502
    assert "could not reach" in response.json()["detail"]
    detail = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert detail["status"] == "failed"
    assert detail["failure_reason"] == "kubectl connectivity lost (permanent): boom"


async def test_rehabilitate_after_the_ttl_passed_gives_an_hour_and_the_cluster_stays(app, client, auth_headers):
    """DR-0065: its TTL ran out and the destroy failed. The timer poll after the request
    used to destroy it again."""
    await _birth_cluster(app, "c1", slug="c1-slug", ttl_hours=2)
    await _promote_to_active(app, "c1")
    async with app.uow() as tx:
        record = app.repos.clusters.load(tx, "c1")
        failed = dataclasses.replace(
            record, state=ClusterState.DESTROY_FAILED, failure_reason="boom",
            pre_destroy_state=ClusterState.ACTIVE, version=record.version + 1,
        )
        app.repos.clusters.persist(tx, failed, expected_version=record.version, clock=app.clock)
    app.clock.advance(timedelta(hours=5))

    response = await client.post("/api/clusters/c1/rehabilitate", headers=auth_headers)
    assert response.status_code == 200
    await app.timers._fire_due()

    detail = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert detail["status"] == "active"
    assert detail["expires_at"] == (app.clock.now() + timedelta(hours=1)).isoformat()

    app.clock.advance(timedelta(hours=1))  # the new end is a real one
    await app.timers._fire_due()
    detail = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert detail["status"] != "active"


async def test_rehabilitate_cluster_that_failed_provisioning_is_409_and_stays_failed(app, client, auth_headers):
    """No kubeconfig means provisioning never finished: there is no cluster to return to,
    and the machine alone would have marked it ACTIVE."""
    await _birth_cluster(app, "c1", slug="c1-slug")
    await app.dispatcher.apply(
        "cluster", "c1", ProvisionFailed(at=app.clock.now(), actor="engine:run:r1", reason="ssh gate timed out"),
    )
    backend = _install_fake_kubectl(app)

    response = await client.post("/api/clusters/c1/rehabilitate", headers=auth_headers)

    assert response.status_code == 409
    assert "cannot be rehabilitated" in response.json()["detail"]
    assert backend.call_log == []  # nothing to probe with
    detail = (await client.get("/api/clusters/c1", headers=auth_headers)).json()
    assert detail["status"] == "failed"


# ---------------------------------------------------------------------------
# GET /audit -- actor, not trigger/initiated_by (ui-contract worklist 12)
# ---------------------------------------------------------------------------


async def test_audit_rows_expose_actor(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug", actor="api:test-user")

    response = await client.get("/api/clusters/c1/audit", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert "audit" in body
    assert len(body["audit"]) == 1
    entry = body["audit"][0]
    assert entry["actor"] == "api:test-user"
    assert entry["from_state"] == "new"
    assert entry["to_state"] == "provisioning"
    assert "trigger" not in entry
    assert "initiated_by" not in entry


async def test_audit_unknown_cluster_is_404(client, auth_headers):
    response = await client.get("/api/clusters/does-not-exist/audit", headers=auth_headers)
    assert response.status_code == 404


# ---------------------------------------------------------------------------
# GET /deployments -- cluster-scoped, DB-only
# ---------------------------------------------------------------------------


async def test_cluster_deployments_list_shape(client, auth_headers):
    create = await client.post(
        "/api/version-update", headers=auth_headers,
        json={
            "repo": "exampleco-core", "branch": "feature/cluster-deployments-test",
            "image": "ghcr.io/exampleco/exampleco-core:feature-cluster-deployments-test-cd1", "commit": "cd1",
        },
    )
    cluster_id = create.json()["cluster_id"]
    deployment_id = create.json()["deployment_id"]

    response = await client.get(f"/api/clusters/{cluster_id}/deployments", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert "deployments" in body
    entry = next(d for d in body["deployments"] if d["deployment_id"] == deployment_id)
    assert set(entry) == {
        "deployment_id", "cluster_id", "environment", "status", "manifest_version",
        "resolved_images", "superseded_by", "deployed_by", "failure_reason", "deployed_at",
    }
    assert "error_message" not in entry
    assert "services" not in entry


async def test_cluster_deployments_unknown_cluster_is_404(client, auth_headers):
    response = await client.get("/api/clusters/does-not-exist/deployments", headers=auth_headers)
    assert response.status_code == 404


# ---------------------------------------------------------------------------
# Provider-plane reads -- pods/pod details/logs/events, OUTSIDE any uow (DR-0008)
# ---------------------------------------------------------------------------


async def test_pods_without_kubeconfig_is_404(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")  # still PROVISIONING -- no kubeconfig yet
    response = await client.get("/api/clusters/c1/pods", headers=auth_headers)
    assert response.status_code == 404


async def test_pods_pod_details_logs_events_shapes(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _set_kubeconfig(app, "c1")
    _install_fake_kubectl(app)

    pods = await client.get("/api/clusters/c1/pods", headers=auth_headers)
    assert pods.status_code == 200
    pods_body = pods.json()
    assert "pods" in pods_body
    assert pods_body["pods"][0]["name"] == _SEEDED_POD
    assert pods_body["pods"][0]["namespace"] == _NAMESPACE
    requests, limits = {"cpu_millicores": 100, "memory_bytes": 64 * 1024**2}, {"cpu_millicores": None, "memory_bytes": 128 * 1024**2}
    assert (pods_body["pods"][0]["requests"], pods_body["pods"][0]["limits"]) == (requests, limits)

    detail = await client.get(f"/api/clusters/c1/pods/{_NAMESPACE}/{_SEEDED_POD}", headers=auth_headers)
    assert detail.status_code == 200
    pod = detail.json()["pod"]
    assert pod["name"] == _SEEDED_POD
    assert "hostIP" in pod
    assert "initContainers" in pod
    assert [(part["requests"], part["limits"]) for part in (pod, pod["containers"][0])] == [(requests, limits)] * 2
    # A secret is a reference (DR-0051), and the response says so: without
    # `valueFrom` the SPA cannot tell it from a variable that is empty.
    assert pod["containers"][0]["env"] == [
        {"name": "LOG_LEVEL", "value": "info"},
        {
            "name": "DATABASE_PASSWORD", "value": "",
            "valueFrom": {"secretKeyRef": {"name": "web-secrets", "key": "database_password-5b96677c"}},
        },
    ]

    missing = await client.get(f"/api/clusters/c1/pods/{_NAMESPACE}/does-not-exist", headers=auth_headers)
    assert missing.status_code == 404

    logs = await client.get(f"/api/clusters/c1/pods/{_NAMESPACE}/{_SEEDED_POD}/logs", headers=auth_headers)
    assert logs.status_code == 200
    assert "logs" in logs.json()
    assert _SEEDED_POD in logs.json()["logs"]

    events = await client.get("/api/clusters/c1/events", headers=auth_headers)
    assert events.status_code == 200
    assert "events" in events.json()
    assert len(events.json()["events"]) == 2


async def test_pod_logs_accepts_tail_and_container_params(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _set_kubeconfig(app, "c1")
    _install_fake_kubectl(app)

    response = await client.get(
        f"/api/clusters/c1/pods/{_NAMESPACE}/{_SEEDED_POD}/logs?tail_lines=50&container=web&previous=false",
        headers=auth_headers,
    )
    assert response.status_code == 200


async def test_provider_plane_read_holds_no_uow_lock(app, client, auth_headers):
    """DR-0008: a provider-plane read must never straddle an open ``uow()``
    transaction. Proven here by making the fake kubectl transport artificially
    slow and confirming an UNRELATED write (extending a second cluster's TTL)
    completes promptly rather than queuing behind the still-open provider call --
    if the router (or ``ClusterService``) held the DR-0008 lock across the
    kubectl call, this second request would stall for the same duration."""
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _set_kubeconfig(app, "c1")
    await _birth_cluster(app, "c2", slug="c2-slug", ttl_hours=2)

    backend = FakeKubectlBackend()
    inner = FakeKubectlTransport(backend, frozenset())

    class _SlowTransport:
        async def run(self, argv, **kwargs):
            await asyncio.sleep(0.3)
            return await inner.run(argv, **kwargs)

        def stream(self, *args, **kwargs):
            return inner.stream(*args, **kwargs)

    _install_fake_kubectl(app, backend=backend, transport=_SlowTransport())

    pods_task = asyncio.ensure_future(client.get("/api/clusters/c1/pods", headers=auth_headers))
    await asyncio.sleep(0.05)  # let the pods request actually reach the slow kubectl call

    start = time.monotonic()
    extend = await client.post("/api/clusters/c2/extend", headers=auth_headers, json={"ttl_hours": 1})
    elapsed = time.monotonic() - start

    assert extend.status_code == 200
    assert elapsed < 0.2, "extend was blocked behind the in-flight provider read -- DR-0008 violation"

    pods = await pods_task
    assert pods.status_code == 200


async def test_pod_logs_unknown_cluster_is_404(client, auth_headers):
    response = await client.get(
        f"/api/clusters/does-not-exist/pods/{_NAMESPACE}/{_SEEDED_POD}/logs", headers=auth_headers
    )
    assert response.status_code == 404


async def test_events_without_kubeconfig_is_404(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")
    response = await client.get("/api/clusters/c1/events", headers=auth_headers)
    assert response.status_code == 404


# ---------------------------------------------------------------------------
# GET /api/clusters/{id}/kubeconfig -- DR-0053
# ---------------------------------------------------------------------------


async def _headers_for(app, permissions: list[str], *, environment: str = "all") -> dict[str, str]:
    _, plaintext = await app.services.api_keys.create_api_key(
        username="deploy-vm", environment=environment, permissions=permissions
    )
    return {"Authorization": f"Bearer {plaintext}"}


async def test_kubeconfig_returns_the_decrypted_file_by_id_or_slug(app, client, caplog):
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _promote_to_active(app, "c1")
    await _set_kubeconfig(app, "c1")
    headers = await _headers_for(app, ["kubeconfig:read"])
    with caplog.at_level("INFO", logger="seedpod.app.services.cluster_service"):
        by_id = await client.get("/api/clusters/c1/kubeconfig", headers=headers)
    by_slug = await client.get("/api/clusters/c1-slug/kubeconfig", headers=headers)
    assert by_id.status_code == 200
    assert by_id.json() == {"cluster_id": "c1", "slug": "c1-slug", "status": "active", "kubeconfig": FAKE_KUBECONFIG}
    assert by_slug.json() == by_id.json()
    # The log line is the only record of who took a copy.
    assert any("api:deploy-vm" in r.getMessage() and "c1" in r.getMessage() for r in caplog.records)


async def test_kubeconfig_needs_its_own_scope(app, client):
    """``clusters:*`` must not admit it -- that is why the scope is not ``clusters:kubeconfig``."""
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _set_kubeconfig(app, "c1")
    for permissions in (["clusters:read"], ["clusters:*"], ["deployments:*", "secrets:*"]):
        response = await client.get("/api/clusters/c1/kubeconfig", headers=await _headers_for(app, permissions))
        assert response.status_code == 403, permissions
    for permissions in (["kubeconfig:read"], ["kubeconfig:*"], ["*"]):
        response = await client.get("/api/clusters/c1/kubeconfig", headers=await _headers_for(app, permissions))
        assert response.status_code == 200, permissions


async def test_kubeconfig_needs_a_key_whose_environment_admits_the_cluster(app, client):
    """DR-0053: the key's environment must be ``'all'`` or the cluster's own."""
    await _birth_cluster(app, "c1", slug="c1-slug", environment="ephemeral")
    await _set_kubeconfig(app, "c1")
    await _birth_cluster(app, "s1", slug="s1-slug", environment="staging")
    await _set_kubeconfig(app, "s1", environment="staging")

    ephemeral_key = await _headers_for(app, ["kubeconfig:read"], environment="ephemeral")
    assert (await client.get("/api/clusters/c1/kubeconfig", headers=ephemeral_key)).status_code == 200
    refused = await client.get("/api/clusters/s1-slug/kubeconfig", headers=ephemeral_key)
    assert refused.status_code == 403
    assert "'ephemeral'" in refused.json()["detail"] and "'staging'" in refused.json()["detail"]

    staging_key = await _headers_for(app, ["kubeconfig:read"], environment="staging")
    assert (await client.get("/api/clusters/s1/kubeconfig", headers=staging_key)).status_code == 200
    assert (await client.get("/api/clusters/c1/kubeconfig", headers=staging_key)).status_code == 403

    # The super-wildcard grants every scope, not every environment.
    scoped_admin = await _headers_for(app, ["*"], environment="production")
    assert (await client.get("/api/clusters/c1/kubeconfig", headers=scoped_admin)).status_code == 403


async def test_kubeconfig_requires_auth(app, client):
    await _birth_cluster(app, "c1", slug="c1-slug")
    await _set_kubeconfig(app, "c1")
    response = await client.get("/api/clusters/c1/kubeconfig")
    assert response.status_code == 401


async def test_kubeconfig_before_provisioning_finishes_is_404(app, client, auth_headers):
    await _birth_cluster(app, "c1", slug="c1-slug")  # still PROVISIONING -- no kubeconfig yet
    response = await client.get("/api/clusters/c1/kubeconfig", headers=auth_headers)
    assert response.status_code == 404


async def test_kubeconfig_unknown_cluster_is_404(client, auth_headers):
    response = await client.get("/api/clusters/nope/kubeconfig", headers=auth_headers)
    assert response.status_code == 404


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------


async def test_list_clusters_requires_auth(client):
    response = await client.get("/api/clusters")
    assert response.status_code == 401
