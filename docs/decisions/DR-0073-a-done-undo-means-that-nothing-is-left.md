---
title: DR-0073 — a done undo means that nothing is left
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
amends: DR-0034-dns-records-both-directions.md   # decision 6
---

# DR-0073: a done undo means that nothing is left

**Status: ACTIVE.** Amends coherence-review Conflict 7 (the undo of `ProviderStep`), seam C §5.3 (`DestroyInstance`,
`DestroyOutcome`) and §5.5 (`undo_for`), and DR-0034 decision 6.

## Context

When a run fails, the engine undoes its steps and stores `undo_status` for each. `done` was stored in three cases where
something could still exist. Then `undo_incomplete` stayed empty, and nobody was told. On DigitalOcean that is a machine
that costs money.

1. The undo ran the provider's destroy and dropped the answer. kind answers `DESTROY_FAILED` when its delete fails. tart
   answers `DESTROYING` when it stopped the VM and could not delete it.
2. A create that ended before an ID was noted had no inverse, so the undo did nothing. DigitalOcean gives the ID only in
   the answer to the create. If that answer is an error or does not come in time, the droplet can exist.
3. `dns.create_record` did nothing if its answer was lost (DR-0034 decision 6), and that counted as done.

The code named reconciliation as the safety net for case 2. It is not one. A failed provision leaves its cluster
`failed`, and reconciliation does nothing for a machine whose cluster is `failed`.

## Decision

**1. `done` means that nothing of the step is left.** An undo that knows that something is left, or cannot find out,
raises. The engine then stores `failed`, adds the step to `undo_incomplete`, and logs the reason.

**2. The undo reads the `DestroyOutcome`.** `DESTROY_FAILED` fails it at once. An outcome that names `stuck_resources`
is tried again on the step's Schedule, and then fails it. tart now names the VM there when its delete fails.
`DESTROYING` with no `stuck_resources` is done: it is DigitalOcean's normal answer, and says that it took the delete.

**3. The undo of `CreateInstance` always destroys.** `DestroyInstance` has a new field, `cluster_uuid`, which only this
undo sets. With no ID, DigitalOcean looks for the tag `cluster-uuid:{uuid}`, which is set in the create itself, and
refuses a droplet without it. It does not use the old `cluster-{slug}` tag: a slug is used again, so that tag can be on
the machine of another cluster. kind and tart note the name before they make anything. With no note they made nothing,
and they leave a machine of that name alone.

**4. A DNS record is still never deleted on a guess, but the undo says so.** If an answer was lost, the undo looks at the
record of that name. If it points at this run's address, nobody can tell whether the run made it or only changed it, so
the undo fails. If there is no record, or it points somewhere else, the undo is done. A first try that Cloudflare refused
made nothing, and is done with no look.

**5. A provider step with an undo and no inverse fails its undo.** No verb is in this state today.

An unreachable provider keeps its own path (Conflict 5): the run waits, and the undo fails only at the end of that time.

## Options not taken

- **Probe after `DESTROYING` until the machine is gone.** DigitalOcean shows a droplet as active for some seconds after
  it took the delete, so the undo would need a wait loop, or it would fail when all is well.
- **A new `DestroyStatus` for tart.** The gate of `infra.destroy_instance` treats `DESTROYING` as "ask again", and that
  stays right.
- **Call every create with no ID failed.** A refused create (no stock, no quota) is the common case and makes nothing.

## Consequences

- If a DigitalOcean token is refused, the undo of the create fails too, because it cannot look. The page then warns
  although nothing was made.
- The look by tag goes by what DigitalOcean lists at that moment. A create that DigitalOcean finishes after the look is
  not found. The undo of `instance.create` has the same limit.
- Runs that ended before this version keep their stored result. An old `done` on a create with no ID can be wrong, and
  the Workflows page no longer warns about it.
- With `delete_on_destroy: false`, tart stops the VM and keeps it on purpose. That is still done.

## What pins it

- `tests/engine/test_undo_result.py` — each case through the real engine and the real provider, with the fault in the
  transport.
- `tests/providers/test_compensation.py` — the inverse of a create is never `None`.
- `ui/src/workflows/model.test.js` — the words of the page.
