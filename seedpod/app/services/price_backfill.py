"""Give old clusters an estimated price (DR-0075 decision 4), for ``seedpod-bootstrap backfill-prices``.

The price is today's list price, so it is always an estimate. The size is the one the cluster got, if that is
recorded; else the first size of the mapping for what it asked for.

Safe while the server runs: it reads in one short transaction, asks DigitalOcean with none open, and writes in
a second short one, only where there is still no price.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

import httpx

from seedpod.core import costs
from seedpod.core.size_selection import SizeInfo, choose_size_key, size_list
from seedpod.data.repositories import ClusterRepository, ClusterRow
from seedpod.data.uow import UnitOfWork
from seedpod.providers.contract import ListSizes, Provider, Result
from seedpod.providers.digitalocean import DigitalOceanConfig, DigitalOceanProvider

__all__ = ["BackfillReport", "backfill_from_digitalocean", "backfill_prices"]


@dataclass
class BackfillReport:
    candidates: int = 0
    priced: int = 0  # written, or (dry run) would be written
    skipped: list[tuple[str, str]] = field(default_factory=list)  # (cluster slug, why)


@dataclass(frozen=True)
class _Estimate:
    cluster_id: str
    hourly_price: float
    size_vcpu: int | None = None
    size_memory_mb: int | None = None
    size_disk_gb: int | None = None


def _estimate(
    row: ClusterRow, sizes: Mapping[str, SizeInfo], mapping: Mapping[str, Sequence[str]], default_size: str
) -> _Estimate | str:
    """The estimate, or why there is none."""
    recorded = row.provider_config.get("size")
    if isinstance(recorded, str) and recorded:
        name, got = recorded, True
    else:
        spec = row.provider_config.get("node_specification")
        cpu, memory = None, None
        if isinstance(spec, Mapping):
            cpu, memory = costs.usable_count(spec.get("cpu_cores")), costs.usable_count(spec.get("memory_gb"))
        if cpu is None or memory is None:
            return "no record of a size or of what it asked for"
        key = choose_size_key(mapping, cpu, memory)
        name, got = (default_size if key is None else size_list(mapping[key])[0]), False
    info = sizes.get(name)
    price = costs.usable_price(info.price_hourly) if info else None
    if info is None or price is None:
        return f"size {name} is not in DigitalOcean's list with a price"
    if not got:  # the figures describe the size it got, which is not recorded
        return _Estimate(row.id, price)
    return _Estimate(
        row.id, price, costs.usable_count(info.vcpus), costs.usable_count(info.memory_mb),
        costs.usable_count(info.disk_gb),
    )


async def backfill_prices(
    provider: Provider, uow: UnitOfWork, *, mapping: Mapping[str, Sequence[str]], default_size: str, dry_run: bool
) -> BackfillReport:
    repo = ClusterRepository()
    async with uow() as tx:
        rows = repo.list_unpriced(tx, "digitalocean")
    report = BackfillReport(candidates=len(rows))
    if not rows:
        return report
    sizes: dict[str, SizeInfo] = {}
    async for event in provider.execute(ListSizes()):
        if isinstance(event, Result):
            sizes = {info.slug: info for info in event.value}

    estimates: list[_Estimate] = []
    for row in rows:
        estimate = _estimate(row, sizes, mapping, default_size)
        if isinstance(estimate, str):
            report.skipped.append((row.slug, estimate))
        else:
            estimates.append(estimate)
    if dry_run:
        report.priced = len(estimates)
        return report
    async with uow() as tx:
        for e in estimates:
            report.priced += repo.set_estimated_price(
                tx, e.cluster_id, hourly_price=e.hourly_price, size_vcpu=e.size_vcpu,
                size_memory_mb=e.size_memory_mb, size_disk_gb=e.size_disk_gb,
            )
    return report


async def backfill_from_digitalocean(config: DigitalOceanConfig, uow: UnitOfWork, *, dry_run: bool) -> BackfillReport:
    """With a client of its own, closed when it is done: the command is one-shot."""
    async with httpx.AsyncClient() as client:
        return await backfill_prices(
            DigitalOceanProvider(config, client), uow, mapping=config.node_size_mapping,
            default_size=config.default_droplet_size, dry_run=dry_run,
        )
