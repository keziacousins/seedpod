---
title: DR-0065 — a rehabilitated cluster has at least an hour
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
---

# DR-0065: a rehabilitated cluster has at least an hour

**Status: ACTIVE — the option was chosen by Kezia, 2026-12-22.** Amends the `AdoptRequested` rows of the seam A
cluster table, and decision 1 of DR-0049.

## Context

A cluster's TTL passes, seedpod destroys it, and the destroy fails. The cluster is `destroy-failed` and may still
run. `POST /api/clusters/{id}/rehabilitate` made it `active` and armed the ttl timer with the old `expires_at`. That
time had passed, so the timer fired on the next poll and the cluster went to `destroying` within a second. The rules
for `destroyed`, `zombie` and `failed` did the same.

There was no other way back. `extend` accepts only `active` and `provisioning` clusters.

This was not a decision. v1's rehabilitate names this case as its first use ("TTL expired but the cluster still
exists"), but it kept the old `expires_at` too, and v1 had a periodic job to destroy expired clusters.

## Decision

**1. `AdoptRequested` leaves at least one hour.** From `failed`, `destroy-failed`, `destroyed` and `zombie`:

| The old `expires_at` | The new one |
|---|---|
| none | none |
| more than 1 hour after the request | unchanged |
| passed, or less than 1 hour after the request | 1 hour after the request |

The record and the ttl timer get the same time. The rule is in the machine and uses the event's `at`, so `core/`
still reads no clock. The hour is a constant, `ADOPT_MIN_TTL`.

**2. The minimum also covers a cluster with minutes left.** It has the same problem a little later: nobody can check
it and extend it in that time.

**3. The API does not change.** The request has no body. To keep the cluster longer, extend it after it is `active`.

**4. The UI allows it.** The Fleet page disabled Rehabilitate for a cluster whose time had passed. It no longer does.
The dialog says when the cluster gets the hour, and to extend it afterwards for longer.

## Options not taken

- **The request carries the hours.** It changes the event, the API, seedpodctl and the UI, for what `extend` does.
- **Refuse when the time has passed.** Clear, but the cluster still cannot be brought back.

## Consequences

- Rehabilitating by mistake costs at most one more hour of an expired cluster. It never becomes permanent.
- `extend` refuses production clusters. A production cluster with a TTL that passed gets the hour and no more.
- `unmanaged` clusters are not affected: seedpod discovered them, and they have no TTL.

## What pins it

- `tests/core/test_cluster_table.py::test_adopt_requested_leaves_at_least_the_minimum_ttl` — the four states, each with
  a passed, a near, a later and no `expires_at`.
- `tests/api/test_clusters.py::test_rehabilitate_after_the_ttl_passed_gives_an_hour_and_the_cluster_stays` — through the
  router, the dispatcher and the timer poll.
- `ui/src/fleet/cluster/rows.test.js` and `ui/e2e/cluster.spec.js` — the words of the dialog, and the way back in the UI.
