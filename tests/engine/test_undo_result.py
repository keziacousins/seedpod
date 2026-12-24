"""tests/engine/test_undo_result.py: the stored result of an undo is what the provider said (DR-0073).

``undo_status = 'done'`` means that nothing of the step is left. Each test runs a small workflow through the real
engine, the real verb and the real provider or service, over a fake TRANSPORT. No Mock/patch.
"""

from __future__ import annotations

import asyncio
import dataclasses
import uuid
from datetime import UTC, datetime

import httpx
import pytest

from seedpod.core.clock import FrozenClock
from seedpod.core.cluster_spec import ClusterConfiguration, ClusterSpecification, NodeSpecification
from seedpod.core.dns_record import DnsIntent
from seedpod.data.database import Database
from seedpod.data.repositories import WorkflowStepRepository
from seedpod.data.uow import UnitOfWork
from seedpod.engine.steps.dns import DnsCreateRecord
from seedpod.engine.steps.infra import InfraCreateInstance
from seedpod.providers.contract import SubprocessResult
from seedpod.providers.digitalocean import DigitalOceanProvider
from seedpod.providers.kind import KindProvider
from seedpod.services.dns import DnsConfig, DnsService
from tests.conformance.digitalocean_harness import DigitalOceanHarness
from tests.conformance.fake_digitalocean import FakeDigitalOceanTransport
from tests.conformance.fake_kind import FakeKindTransport
from tests.conformance.harness import Fault
from tests.conformance.kind_harness import KindHarness
from tests.conformance.tart_harness import TartHarness
from tests.engine.fakes import PermanentStep, build_engine
from tests.engine.test_integration_flows import _insert_run
from tests.services.fake_cloudflare import FakeCloudflareBackend, FakeCloudflareTransport

NOW = datetime(2026, 7, 13, 12, 0, 0, tzinfo=UTC)
CLUSTER = "c-undo-result"
SLUG = "demo-cluster"
ADDRESS = "203.0.113.9"

HEAD = """
workflow: provision-fake
version: 1
inputs:
  cluster_id: {type: str}
  spec: {type: ClusterSpecification}
  intent: {type: DnsIntent}
on_failure: compensate
outcome:
  succeeded: {event: ProvisionSucceeded, payload: {public_ip: "203.0.113.9", kubeconfig_ref: "kc-1"}}
  failed:    {event: ProvisionFailed}
  cancelled: {event: ProvisionFailed}
steps:
"""
CREATE = """
  - id: create
    uses: infra.create_instance
    with: {{provider: {provider}, spec: {{from: run.spec}}, cluster_id: {{from: run.cluster_id}}, slug: demo-cluster}}
    timeout_seconds: {timeout}
"""
DNS = """
  - id: dns
    uses: dns.create_record
    with: {{intent: {{from: run.intent}}, slug: demo-cluster, address: "203.0.113.9"}}
    retry: {retry}
"""
BOOM = """
  - id: boom
    uses: fake.permanent
"""


async def _run(tmp_path, steps: str, *, provider=None, dns: DnsService | None = None):
    """Runs the workflow to its end. Returns the run row and the step rows by path."""
    h = build_engine(
        tmp_path, {"provision-fake": HEAD + steps}, [InfraCreateInstance(), DnsCreateRecord(dns=dns), PermanentStep()],
        FrozenClock(NOW), named_types={"ClusterSpecification": ClusterSpecification, "DnsIntent": DnsIntent},
    )
    if provider is not None:
        h.engine._step_services.providers[provider.name] = provider  # noqa: SLF001
    spec = ClusterSpecification(
        node_specification=NodeSpecification(cpu_cores=1, memory_gb=1, region_hint="europe-west"),
        cluster_config=ClusterConfiguration(pod_cidr="10.42.7.0/24", service_cidr="10.43.7.0/24"),
    )
    run_id = str(uuid.uuid4())
    args = {"cluster_id": CLUSTER, "spec": spec.model_dump(mode="json"), "intent": {"zone": "example.com"}}
    await _insert_run(h, run_id, CLUSTER, "provision-fake", args=args)
    await h.engine.start(run_id)
    await h.engine.wait_for(run_id)
    async with h.uow() as tx:
        run = h.run_repo.get(tx, run_id)
        rows = {r.step_path: r for r in h.step_repo.list_for_run(tx, run_id)}
    h.db.dispose()
    assert run.status == "failed"
    return run, rows


def _create(provider: str, timeout: int = 30) -> str:
    return CREATE.format(provider=provider, timeout=timeout)


def _kind(harness: KindHarness, transport: FakeKindTransport) -> KindProvider:
    """With an address as the host, so the test does not wait for a name lookup."""
    config = dataclasses.replace(harness.provider().config, api_server_host="127.0.0.1")
    return KindProvider(config, transport)


# ---- DR-0075: a cost ends where the undo of the create is done ----


async def test_a_done_undo_of_the_create_is_what_the_cost_query_finds(tmp_path):
    harness = DigitalOceanHarness()
    run, rows = await _run(tmp_path, _create("digitalocean") + BOOM, provider=harness.provider())
    assert rows["create"].undo_status == "done"

    db = Database(f"sqlite:///{next(tmp_path.glob('*.db'))}")
    try:
        async with UnitOfWork(db)() as tx:
            assert WorkflowStepRepository().undone_creates(tx, [CLUSTER]) == {CLUSTER: [run.finished_at]}
    finally:
        db.dispose()


# ---- 1. the provider says that the thing was not removed ----


class _KindDeleteFails(FakeKindTransport):
    async def run(self, argv, **kwargs):
        if list(argv[:2]) == ["kind", "delete"]:
            return SubprocessResult(returncode=1, stdout=b"", stderr=b"ERROR: failed to delete cluster")
        return await super().run(argv, **kwargs)


async def test_a_kind_cluster_that_cannot_be_deleted_is_a_failed_undo(tmp_path):
    harness = KindHarness()
    provider = _kind(harness, _KindDeleteFails(harness.backend, frozenset()))

    run, rows = await _run(tmp_path, _create("kind") + BOOM, provider=provider)

    assert f"seedpod-{SLUG}" in harness.backend.present_names()
    assert rows["create"].undo_status == "failed"
    assert run.undo_incomplete == ["create"]


async def test_a_tart_vm_that_is_stopped_but_not_deleted_is_a_failed_undo_after_another_try(tmp_path):
    harness = TartHarness()
    harness.backend.force_delete_failure(f"seedpod-{SLUG}")

    run, rows = await _run(tmp_path, _create("tart") + BOOM, provider=harness.provider())

    assert f"seedpod-{SLUG}" in harness.backend.vms
    assert rows["create"].undo_status == "failed"
    assert run.undo_incomplete == ["create"]
    assert [c for c in harness.backend.call_log if c[1] == "delete"] == [("tart", "delete", f"seedpod-{SLUG}")] * 2


@pytest.mark.parametrize("harness_cls", [KindHarness, TartHarness, DigitalOceanHarness])
async def test_a_machine_that_is_removed_is_a_done_undo(tmp_path, harness_cls):
    """DigitalOcean answers a delete with "destroying": it took the request. That is done, not failed."""
    harness = harness_cls()
    before = await harness.backend_resources()
    provider = harness.provider()
    if harness_cls is KindHarness:
        provider = _kind(harness, FakeKindTransport(harness.backend, frozenset()))

    run, rows = await _run(tmp_path, _create(harness.name) + BOOM, provider=provider)

    assert await harness.backend_resources() == before
    assert rows["create"].undo_status == "done"
    assert run.undo_incomplete is None


# ---- 2. a create that ended before an ID was noted ----


class _NoAnswerToTheCreate(FakeDigitalOceanTransport):
    """DigitalOcean makes the droplet, and the answer never gives its ID: a 500, or silence."""

    silent = False

    async def handle_async_request(self, request):
        response = await super().handle_async_request(request)
        if request.method == "POST" and request.url.path == "/v2/droplets":
            if self.silent:
                await asyncio.Event().wait()
            return self._json(500, {"id": "server_error", "message": "try again"})
        return response


class _SilentAfterTheCreate(_NoAnswerToTheCreate):
    silent = True


def _digitalocean(harness: DigitalOceanHarness, transport_cls=FakeDigitalOceanTransport) -> DigitalOceanProvider:
    config = harness.provider().config
    return DigitalOceanProvider(config, httpx.AsyncClient(transport=transport_cls(harness.backend, frozenset())))


@pytest.mark.parametrize("transport_cls", [_NoAnswerToTheCreate, _SilentAfterTheCreate], ids=["error", "timeout"])
async def test_the_undo_finds_a_droplet_that_has_no_noted_id_by_its_cluster_uuid(tmp_path, transport_cls):
    """The other droplet has the same slug and another cluster's uuid. It must stay."""
    harness = DigitalOceanHarness()
    other = harness.backend.seed_droplet(tags=[f"cluster-{SLUG}", "cluster-uuid:c-other"])
    before = set(harness.backend.droplets)

    run, rows = await _run(
        tmp_path, _create("digitalocean", timeout=1), provider=_digitalocean(harness, transport_cls)
    )

    assert rows["create"].status == "failed"
    assert rows["create"].notes == {}
    assert ("POST", "/droplets") in [r[:2] for r in harness.backend.requests]
    assert set(harness.backend.droplets) == before
    assert other in before
    assert rows["create"].undo_status == "done"
    assert run.undo_incomplete is None


async def test_a_create_that_was_refused_leaves_nothing_and_its_undo_is_done(tmp_path):
    harness = DigitalOceanHarness()
    harness.backend.intercept = lambda r: (
        httpx.Response(422, json={"id": "unprocessable_entity", "message": "droplet limit"})
        if (r.method, r.url.path) == ("POST", "/v2/droplets") else None
    )

    run, rows = await _run(tmp_path, _create("digitalocean"), provider=_digitalocean(harness))

    assert rows["create"].undo_status == "done"
    assert run.undo_incomplete is None


async def test_the_undo_never_deletes_a_droplet_that_does_not_carry_the_uuid(tmp_path):
    """If the list by tag shows something else, the undo removes nothing and says so."""
    harness = DigitalOceanHarness()
    other = harness.backend.seed_droplet(tags=["cluster-uuid:c-other"])
    lists = []

    def answer(request):
        if request.method == "GET" and "tag_name" in request.url.params:
            lists.append(request)
            if len(lists) > 1:  # the first is the create's own look
                return httpx.Response(200, json={"droplets": [harness.backend.droplets[other]]})
        if (request.method, request.url.path) == ("POST", "/v2/droplets"):
            return httpx.Response(422, json={"id": "unprocessable_entity", "message": "droplet limit"})
        return None

    harness.backend.intercept = answer
    run, rows = await _run(tmp_path, _create("digitalocean"), provider=_digitalocean(harness))

    assert other in harness.backend.droplets
    assert rows["create"].undo_status == "failed"
    assert run.undo_incomplete == ["create"]


async def test_an_unreachable_provider_parks_the_undo_and_then_fails_it(tmp_path):
    """Unreachable keeps its own path (Conflict 5): the undo waits, and only the end of the budget fails it."""
    harness = DigitalOceanHarness()
    posted = []

    def answer(request):
        if posted:
            raise httpx.ConnectTimeout("no answer", request=request)
        if (request.method, request.url.path) == ("POST", "/v2/droplets"):
            posted.append(request)
            return httpx.Response(500, json={"id": "server_error", "message": "try again"})
        return None

    harness.backend.intercept = answer
    run, rows = await _run(tmp_path, _create("digitalocean"), provider=_digitalocean(harness))

    assert rows["create"].undo_status == "failed"
    assert run.undo_incomplete == ["create"]
    assert run.error["kind"] == "transient"  # the run failed on the create, not on the unreachable undo


async def test_a_kind_create_that_noted_no_name_made_nothing_and_leaves_a_cluster_of_that_name(tmp_path):
    """kind notes the name before it makes anything. So with no note, a cluster of that name is not this run's."""
    harness = KindHarness()
    harness.backend.seed_cluster(f"seedpod-{SLUG}")
    broken: list[bool] = []

    class _FirstLookFails(FakeKindTransport):
        async def run(self, argv, **kwargs):
            if not broken:
                broken.append(True)
                await asyncio.Event().wait()
            return await super().run(argv, **kwargs)

    provider = _kind(harness, _FirstLookFails(harness.backend, frozenset()))
    run, rows = await _run(tmp_path, _create("kind", timeout=1), provider=provider)

    assert rows["create"].notes == {}
    assert f"seedpod-{SLUG}" in harness.backend.present_names()
    assert rows["create"].undo_status == "done"
    assert run.undo_incomplete is None


# ---- dns.create_record ----


class _LostAnswer(FakeCloudflareTransport):
    """The record is made, and the answer to the POST is lost ``times`` times."""

    times = 99

    async def handle_async_request(self, request):
        response = await super().handle_async_request(request)
        if request.method == "POST" and self.times:
            self.times -= 1
            raise httpx.ReadTimeout("no answer", request=request)
        return response


def _dns(transport) -> DnsService:
    return DnsService(DnsConfig(api_token="t"), httpx.AsyncClient(transport=transport))  # pragma: allowlist secret


def _zone() -> FakeCloudflareBackend:
    backend = FakeCloudflareBackend()
    backend.add_zone("example.com")
    return backend


async def test_a_record_whose_answer_was_lost_is_kept_and_the_undo_says_so(tmp_path):
    backend = _zone()
    run, rows = await _run(tmp_path, DNS.format(retry="none"), dns=_dns(_LostAnswer(backend)))

    assert [r["content"] for r in backend.dns_records.values()] == [ADDRESS]
    assert rows["dns"].undo_status == "failed"
    assert run.undo_incomplete == ["dns"]


async def test_a_record_that_a_later_try_found_is_kept_and_the_undo_says_so(tmp_path):
    transport = _LostAnswer(backend := _zone())
    transport.times = 1
    run, rows = await _run(tmp_path, DNS.format(retry="api_default") + BOOM, dns=_dns(transport))

    assert rows["dns"].output["created"] is False
    assert len(backend.dns_records) == 1
    assert rows["dns"].undo_status == "failed"
    assert run.undo_incomplete == ["dns"]


@pytest.mark.parametrize("content", [None, "198.51.100.7"], ids=["no record", "another address"])
async def test_a_record_that_was_never_made_is_a_done_undo(tmp_path, content):
    backend = _zone()
    if content:
        backend.add_record(zone_id=backend.zones["example.com"], name=f"{SLUG}.example.com", content=content)

    class _WriteFails(FakeCloudflareTransport):
        async def handle_async_request(self, request):
            if request.method in ("POST", "PUT"):
                raise httpx.ConnectTimeout("no answer", request=request)
            return await super().handle_async_request(request)

    run, rows = await _run(tmp_path, DNS.format(retry="none"), dns=_dns(_WriteFails(backend)))

    assert [r["content"] for r in backend.dns_records.values()] == ([content] if content else [])
    assert rows["dns"].undo_status == "done"
    assert run.undo_incomplete is None


async def test_a_record_that_cloudflare_refused_is_a_done_undo(tmp_path):
    """A bad token fails the look as well. It must not look like something left behind."""
    backend = _zone()
    run, rows = await _run(tmp_path, DNS.format(retry="none"), dns=_dns(FakeCloudflareTransport(backend, frozenset({Fault.AUTH}))))

    assert backend.dns_records == {}
    assert rows["dns"].undo_status == "done"
    assert run.undo_incomplete is None
