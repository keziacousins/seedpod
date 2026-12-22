---
title: DR-0061 — a droplet size has equivalents, and a cost limit decides which ones seedpod may use
type: decision
status: active
created: 2026-12-17
updated: 2026-12-21
---

# DR-0061: a droplet size has equivalents within a cost limit

**Status: ACTIVE — accepted by Kezia, 2026-12-21.** It amends DR-0056 decision 2. Decision 4 was made
clearer when the build started: see the note there.

## Context

DigitalOcean sometimes stops offering a size in a region for some hours. It then refuses
`POST /v2/droplets` with a 422: "Size is not available in this region."

- On 2026-12-17, ams3 refused `s-4vcpu-8gb` from 08:37 to at least 10:57 UTC. Three proof-stack
  deploys failed at the create step. The same request worked at 05:16. ams3 offers the size again now.
- This happened before. On 2026-11-13 the regular `s-4vcpu-8gb` went away in ams3, fra1 and nyc3, and
  the mapping was changed by hand to `s-4vcpu-8gb-intel`. On 2026-11-26 fra1 refused the Intel size
  and offered the regular one again. The mapping was changed back by hand.
- On 2026-12-21 at 10:26 UTC, ams3 refused `s-4vcpu-8gb` again. Two instances failed.
- In each case an equivalent size was on offer in the same region. On 2026-12-17 ams3 offered
  `s-4vcpu-8gb-amd` and `s-4vcpu-8gb-intel`: 4 vCPU, 8 GB, 160 GB disk, at $56 a month
  against $48.
- `_post_droplet` makes every 422 a `PermanentError(CAPACITY)`. The step fails at once, with no
  retry and no other size.
- `GET /v2/regions` is not reliable proof. On 2026-11-26 fra1 listed the Intel size and still
  refused it.

## Decision

**1. A size mapping names an ordered list of equivalents.** In `config/providers/digitalocean.yml`,
a `node_size_mapping` value can be a list. The first entry is the preferred size. A single string
stays valid and means a list of one.

```yaml
node_size_mapping:
  "4,8": [s-4vcpu-8gb, s-4vcpu-8gb-amd, s-4vcpu-8gb-intel]
```

The closest-match fallback chooses the mapping key, as it does now. It then uses that key's list.

**2. An equivalent is never smaller.** At create time, seedpod skips a candidate that has fewer vCPUs,
less memory or less disk than the preferred size. It also skips a candidate with fewer vCPUs or less
memory than the mapping key. Sizes come from `GET /v2/sizes`.

**3. A cost limit says how much more an equivalent may cost.** The provider configuration has
`size_fallback.max_price_increase_percent`. Seedpod compares `price_hourly` of each candidate with the
preferred size, from the same `GET /v2/sizes`. It skips a candidate above the limit. The default is
`0`: with no setting, seedpod uses only equivalents at the same price or less. A setting of `20`
allows $48 → $56 (+16.7 %).

**4. Selection happens inside one create command.** After the adopt check:

1. One `POST /v2/droplets` for the preferred size, as now. If it succeeds, there is no other request.
2. On a 422, and only if the size has equivalents: one `GET /v2/sizes`. Seedpod keeps the
   equivalents that are `available`, list the region, pass decision 2 and pass decision 3. The order
   of the list stays. If the list does not contain the preferred size, there is nothing to compare
   with, so no equivalent is kept.
3. One `POST /v2/droplets` per kept equivalent, in order. A 422 moves to the next one. Any other
   failure is classified as it is now, and selection stops.
4. If every size is refused or skipped, the command fails with `PermanentError(CAPACITY)`. The message
   names each size, and DigitalOcean's answer or the reason it was skipped. If the `GET` answers with
   an HTTP error, or with something that is not a list of sizes, the command fails with the preferred
   size's CAPACITY error, and the message says that the sizes could not be read and gives the HTTP
   status. If the `GET` times out or cannot reach DigitalOcean, the command fails with
   `InfrastructureUnreachableError`.

*Note, 2026-12-21.* The proposal read the sizes first and filtered the preferred size too. That
contradicted "behavior is the same as now" below: the size lists are not reliable, so a wrong list
could stop a create that works today. The preferred size is now always tried, whatever the list says.

*Note, 2026-12-21, build.* Point 4 said that any failure of the `GET` gives CAPACITY. A timeout or an
unreachable API means "cannot determine state", and the hard rule says that never becomes a refusal. It stays
`InfrastructureUnreachableError`, on the `GET` and on each `POST`. The message for an HTTP error gives the
status, so that a token without the scope to list sizes (403) is not mistaken for a stock-out.

This is not a retry loop. Each request is different. A 422 creates no droplet, so the next request
cannot make a second one. The list bounds the number of requests. There is no sleep. Retrying the
same size later stays with the engine's `Schedule`, and this DR does not add that.

Seedpod does not read the 422 message to tell "size not available" from "droplet limit reached".
A droplet-limit 422 tries the other candidates, which fail the same way. This costs a few requests
and keeps the rule that the provider does not parse free-form messages.

**5. The size used is recorded and shown.** `InstanceCreated` carries the droplet size. The cluster
row adds it as `provider_config.size`, the key that reconciliation already writes for a discovered
droplet. When the size is not the preferred one, the command emits a
`size-substituted` progress event with the preferred size, the size used and both hourly prices. The
workflow run shows it.

**6. An instance template names its equivalents explicitly.** A size in a DigitalOcean template can
have `equivalents`, each with its own `provider_size` and `hourly_price`:

```yaml
large: {vcpu: 4, memory_mb: 8192, provider_size: s-4vcpu-8gb, hourly_price: 0.07143,
        equivalents: [{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}]}
```

The droplet billed is still one the template names (DR-0056 decision 2). When the templates load,
seedpod refuses an equivalent whose `hourly_price` exceeds the cost limit of decision 3. At create
time, decisions 2, 3 and 4 apply as for clusters.

Admission runs before the size is known. It checks the hourly-spend limit with the highest
`hourly_price` among the size and its equivalents. After the create, the instance row records the
size and the hourly price actually used, through `Dispatcher.apply()`. The API, `seedpodctl` and
later admission checks use that price.

## Consequences

- A short stock-out of one size no longer fails a deploy if an equivalent is on offer at an
  accepted price. With the default limit of `0`, behavior is the same as now until an operator sets
  a limit.
- A cluster can cost more than its mapping's first entry suggests, up to the limit. The progress
  event and the stored size make this visible.
- A create whose preferred size is accepted makes no extra request. One that is refused makes one more
  `GET /v2/sizes`, and up to one more `POST` per equivalent.
- The conformance suite gets a new case, C-26, on the fake DigitalOcean API: preferred size refused
  and an equivalent used; a candidate over the cost limit skipped; a smaller candidate skipped; a
  size listed by the region but refused; every candidate refused; the preferred size accepted with no
  extra request.
- The shipped mapping `"4,16": "c-4"` is wrong: `c-4` has 8 GB. It must be
  corrected in the same change.
- Seam C and `config/providers/digitalocean.yml` are edited in place in the same change.

## Not decided here

- Another region when no equivalent is on offer. A region change moves the VPC, the firewalls and
  the latency to the user.
- A retry of the preferred size after a delay.
- An absolute monthly cap in addition to the percentage.
- Equivalents chosen by seedpod from `GET /v2/sizes` with no list in the configuration.
