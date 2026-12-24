"""``seedpod-bootstrap backfill-prices`` (DR-0075 decision 4), over the fake DigitalOcean API."""

from __future__ import annotations

import dataclasses
from datetime import UTC, datetime

import httpx
import pytest

from seedpod.app.services.price_backfill import backfill_prices
from seedpod.core.errors import InfrastructureUnreachableError
from seedpod.data.database import Database
from seedpod.data.migrate import migrate
from seedpod.data.repositories import ClusterRepository
from seedpod.data.uow import UnitOfWork
from seedpod.providers.digitalocean import DigitalOceanConfig, DigitalOceanProvider
from tests.api.test_clusters import _birth_row
from tests.conformance.fake_digitalocean import FakeDigitalOceanBackend, FakeDigitalOceanTransport
from tests.conformance.harness import Fault

NOW = datetime(2026, 8, 1, tzinfo=UTC)
MAPPING = {"4,8": ("s-4vcpu-8gb", "s-4vcpu-8gb-amd")}


def _spec(cpu, memory):
    return {"node_specification": {"cpu_cores": cpu, "memory_gb": memory, "region_hint": "europe-west"}}


ROWS = {
    "got": {"size": "s-2vcpu-4gb", **_spec(4, 8)},  # the size it got wins over what it asked for
    "asked": _spec(3, 6),  # no size recorded: the closest mapping key, then its first size
    "nothing": {},
    "gone": {"size": "s-retired"},
}


@pytest.fixture
async def db(tmp_path):
    database = Database(f"sqlite:///{tmp_path / 't.db'}")
    migrate(database.engine)
    repo = ClusterRepository()
    async with UnitOfWork(database)() as tx:
        for name, config in ROWS.items():
            row = _birth_row(name, slug=name, environment="ephemeral", now=NOW)
            repo.insert(tx, dataclasses.replace(row, provider="digitalocean", provider_config=config, status="destroyed"))
        row = _birth_row("local", slug="local", environment="ephemeral", now=NOW)
        repo.insert(tx, dataclasses.replace(row, provider="kind", status="active"))
        row = _birth_row("busy", slug="busy", environment="ephemeral", now=NOW)
        repo.insert(tx, dataclasses.replace(row, provider="digitalocean", provider_config=_spec(4, 8), status="provisioning"))
    yield database
    database.dispose()


def _provider(backend, faults=()):
    return DigitalOceanProvider(
        DigitalOceanConfig(api_token="t"),  # pragma: allowlist secret
        httpx.AsyncClient(transport=FakeDigitalOceanTransport(backend, frozenset(faults))),
    )


async def _run(db, backend, *, dry_run=False, faults=()):
    return await backfill_prices(
        _provider(backend, faults), UnitOfWork(db), mapping=MAPPING, default_size="s-2vcpu-4gb", dry_run=dry_run)


async def _rows(db):
    async with UnitOfWork(db)() as tx:
        return {r.id: r for r in ClusterRepository().list_all(tx)}


def _price(backend, slug):
    return next(s for s in backend.sizes if s["slug"] == slug)["price_hourly"]


async def test_it_prices_old_clusters_as_estimates_and_says_what_it_could_not(db):
    backend = FakeDigitalOceanBackend()
    report = await _run(db, backend)
    assert (report.candidates, report.priced) == (4, 2)
    assert sorted(slug for slug, _ in report.skipped) == ["gone", "nothing"]
    rows = await _rows(db)
    got, asked = rows["got"], rows["asked"]
    assert (got.hourly_price, got.price_estimated, got.size_vcpu, got.size_memory_mb) == (
        _price(backend, "s-2vcpu-4gb"), True, 2, 4096)
    # an estimate from the mapping does not say which size it got
    assert (asked.hourly_price, asked.price_estimated, asked.size_vcpu) == (_price(backend, "s-4vcpu-8gb"), True, None)
    assert [rows[n].hourly_price for n in ("nothing", "gone", "local", "busy")] == [None] * 4
    assert len([r for r in backend.requests if r[1] == "/sizes"]) == 1


async def test_a_dry_run_changes_nothing(db):
    report = await _run(db, FakeDigitalOceanBackend(), dry_run=True)
    assert report.priced == 2
    assert all(r.hourly_price is None for r in (await _rows(db)).values())


async def test_running_it_again_changes_nothing_more(db):
    backend = FakeDigitalOceanBackend()
    await _run(db, backend)
    before = await _rows(db)
    for size in backend.sizes:
        size["price_hourly"] *= 2  # a later price does not change one a cluster has
    report = await _run(db, backend)
    assert (report.candidates, report.priced) == (2, 0)
    assert await _rows(db) == before


async def test_an_unreachable_api_prices_nothing(db):
    with pytest.raises(InfrastructureUnreachableError):
        await _run(db, FakeDigitalOceanBackend(), faults=(Fault.UNREACHABLE,))
    assert all(r.hourly_price is None for r in (await _rows(db)).values())


async def test_a_price_recorded_meanwhile_is_kept(db):
    async with UnitOfWork(db)() as tx:
        repo = ClusterRepository()
        figures = {"size_vcpu": None, "size_memory_mb": None, "size_disk_gb": None}
        assert repo.set_estimated_price(tx, "got", hourly_price=9.0, **figures)
        assert not repo.set_estimated_price(tx, "got", hourly_price=1.0, **figures)
