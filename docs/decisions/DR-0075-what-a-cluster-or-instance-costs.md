---
title: DR-0075 — seedpod works out what each cluster and instance costs, and shows the size it asked for and got
type: decision
status: active
created: 2026-12-24
updated: 2026-12-24
---

# DR-0075: what a cluster or an instance costs

**Status: ACTIVE.** Kezia asked for cost monitoring, and for the requested and the selected size, and accepted this
design, on 2026-12-24.

## Context

- An instance records its hourly price (DR-0055, DR-0061). Nothing adds the prices up over time.
- A cluster records no price. `clusters.cost_per_hour` and `total_cost` have been 0 since v1: nothing writes them.
- A cluster records the size it asked for (`provider_config.node_specification`) and, since DR-0061, the droplet
  size it got (`provider_config.size`). The UI shows neither.
- DigitalOcean's answer to a create holds the droplet's `size` object: price per hour, vCPUs, memory and disk.
- The state audits of clusters and instances hold the time of each step of a life, for all of them.

## Decision

**1. The price comes from the create.** `InstanceCreated` and `BareInstanceCreated` carry the price per hour and the
size's vCPUs, memory and disk, read from the droplet that DigitalOcean answers with. No extra request is made. What
is missing or not usable is `None`, never 0, and never fails a create. For a cluster the price and the size's figures
go through `InfraAllocated` and `Dispatcher.apply()` to the row. An instance keeps the price from its template, which
admission counts.

**2. Not known is not free.** A price that is not known is `null` in the database and the API. A provider that does not
bill (tart, kind, orbstack) has no price either, and `billed` is false.

**3. The cost is worked out, not stored.** `core/costs.py` is pure. It folds the audit rows into the spans of time in
which a machine existed, and multiplies by the price. There is no accrual job, so nothing can miss a tick or count twice.
- A span starts when the machine was allocated (`InfraAllocated`, `InstanceResourcesAllocated`). A discovered cluster
  starts at its birth. A cluster or instance for which no machine was ever allocated costs 0.
- A span ends on entry to `destroyed`. It starts again if the row leaves `destroyed` (a zombie: the machine still runs).
- If provisioning failed and the undo of the create step is done, the machine is gone (DR-0073), so the span ends there.
- Months are calendar months in UTC. DigitalOcean bills at most 672 hours of a droplet in a month, so a month of one
  machine is capped at 672 hours.
- One cluster is one droplet today. `node_count` does not multiply the price.

**4. Old clusters get an estimate, by a command.** `seedpod-bootstrap backfill-prices` reads DigitalOcean's size list
once and fills clusters with no price: from the size they got if it is recorded, else from the first size of the mapping
for what they asked for. The second kind, and today's price for any old cluster, is an estimate: `price_estimated` is
true and the UI says so. `--dry-run` changes nothing. Running it again changes nothing more.

**5. `GET /api/costs`.** It answers with the months and the items of one month. It uses the existing permissions and
the same visibility as `GET /api/metrics`, but with destroyed items too.

**6. Requested and selected size.** The answers for a cluster and an instance have `node_size`, with what was
requested and what was selected.

**7. `cost_per_hour` and `total_cost` stay in the answer for a cluster,** with real values, and 0 when not known, as now.
They are read from the new values. The two old columns are no longer read.

## API

A cluster and an instance (list and single answers) get these fields:

```json
{
  "node_size": {
    "requested": {"name": null, "vcpu": 4, "memory_mb": 8192, "disk_gb": 25},
    "selected": {"name": "s-4vcpu-8gb", "vcpu": 4, "memory_mb": 8192, "disk_gb": 160}
  },
  "billed": true,
  "hourly_price": 0.07143,
  "price_estimated": false,
  "cost": 1.23
}
```

- `requested.name` is the template's size name for an instance (`large`) and null for a cluster. `requested` is null
  for a cluster with no record of it (a discovered one). `selected` is null when not known. Its figures can each be
  null when only the name is known.
- `cost` is the cost so far of its whole life in USD, or null when there is no price.

`GET /api/costs?month=2026-12` (default: this month; a month that is not `YYYY-MM` is 422):

```json
{
  "now": "…", "currency": "USD", "month": "2026-12",
  "rate_per_hour": 0.35, "rate_estimated": false,
  "running": 5, "running_unpriced": 0,
  "months": [{"month": "2026-12", "cost": 41.2, "clusters": 29.1, "instances": 12.1, "estimated": true, "unpriced": 0}],
  "items": [{
    "kind": "cluster", "id": "…", "name": "…", "slug": "…", "status": "destroyed", "environment": "…",
    "repository": "…", "branch": "…", "template": null, "created_by": "api:ci", "provider": "digitalocean",
    "size": "s-4vcpu-8gb", "hourly_price": 0.07143, "price_estimated": false,
    "running": false, "started_at": "…", "ended_at": "…", "hours": 12.5, "cost": 0.89
  }]
}
```

- `rate_per_hour` and `running` count billed machines that exist now. `rate_estimated` says that the rate holds an
  estimate, and `running_unpriced` how many machines it leaves out. `months` is newest first, with no gaps, from the
  first month with a machine to this one, at most 24.
- `items` are billed machines that existed in `month`; `hours` and `cost` are for that month only. `cost` is null with
  no price, and `unpriced` counts those. `created_by` is the actor of the birth audit row. For an instance `name` is its
  slug, and `repository` and `branch` are null.

## Consequences

- Costs are right after a restart or time offline, because nothing accrues.
- The figures are droplets only: no snapshots, volumes, load balancers, traffic, tax or credits. The UI says so. They
  will not equal the invoice.
- A price that DigitalOcean changes later does not change a cluster that already has one.
- Migration `0010` is additive. An upgrade needs one run of the command for old clusters.
- A cluster that seedpod discovers later has no price until the command is run again.
- A row holds one price. If a failed cluster is tried again at another size, the new price counts for the first try too.
- If a machine is destroyed while its create call still runs, seedpod never records that it was made. It costs 0 here.

## Not decided here

- Budgets, warnings and limits on clusters. Instances have `hourly_spend` (DR-0055).
- Reading DigitalOcean's invoices.
- Keeping usage figures for longer than an hour (DR-0063). Kezia left that as it is.
