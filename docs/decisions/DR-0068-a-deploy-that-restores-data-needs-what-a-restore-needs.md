---
title: DR-0068 — a deploy that restores data needs what a restore needs
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
---

# DR-0068: a deploy that restores data needs what a restore needs

**Status: ACTIVE — ratified by Kezia, 2026-12-22.** Amends DR-0054 rule 6, and decisions 2 and 3 of DR-0028.

## Context

DR-0054 rule 6: a snapshot restore needs a key that admits the target cluster's environment and the environment of the
snapshot's source cluster. `POST /api/snapshots/{id}/restore` enforces it, and needs the `snapshots:create` permission.

That is not the only way to start a restore. A deployment can carry one, in `data_initialization` (DR-0028). It names a
snapshot, or it asks for the latest one that matches. The rule was not applied there.

| Way to start a deployment | Carries a restore |
|---|---|
| `POST /api/presets/{id}/deploy` | yes, from the request |
| `POST /api/deployments/{id}/redeploy` | yes, copied from the original's audit |
| `POST /api/deployments/{id}/retrigger` | no: it runs the rules again, and does not read the old request |
| `POST /api/version-update` | no: the request has no such field |
| the engine: a resumed run, or a deployment that waited for its cluster | only what its own audit has |

There is no webhook route apart from `version-update`, and no route that starts a workflow by name.

## Decision

**1. A chosen snapshot is checked when the deploy is requested.** `DeploymentService.check_restore` refuses it with the
403 of the direct restore, before anything is created. A refused preset deploy does not count as a use.

**2. "Latest" is the newest snapshot that the key admits.** DR-0028 resolves it in the run, and that stays. The run
does not know the key, so the key's environment is stored with the request: `key_environment` in
`resolved_config["data_initialization"]`, a new field of `SnapshotRestoreSpec`. `DeploymentService` writes it. The
request body cannot set it. If no admitted snapshot matches, nothing is restored, as before.

**3. An audit without `key_environment` uses the target cluster's environment.** It is from before this decision. Its
key admitted at least that environment.

**4. A redeploy uses the key that redeploys.** The chosen snapshot is checked again, and the new audit stores the new
key's environment. The original's key does not lend its scope to a later one. `DeploymentService.redeploy` takes
`key_environment` with no default (DR-0054 rule 5).

**5. A deploy that restores also needs `snapshots:create`.** This is for a preset deploy or a redeploy, with a chosen
snapshot or the latest. The effect is that of a direct restore: it copies a snapshot's data into a cluster, and can
replace the data of a cluster that is in use. With `deployments:create` alone, the direct restore is refused, so the
same restore inside a deploy is refused too. A deploy without a restore needs only `deployments:create`.

**6. A snapshot that does not exist is 404 for a scoped key.** Its environment cannot be checked. An `'all'` key needs
no check, so its deploy still starts and fails at the restore step, as before.

## Options not taken

- **Resolve "latest" when the deploy is requested.** The check would be simple, but DR-0028 decision 3 rejects it: a
  newer snapshot can appear before the restore runs.
- **Read the key again in the run.** The run would need the key's id, and a key that was revoked in between would fail
  a deployment that was allowed when it was requested.
- **Limit "latest" to the target cluster's environment for every key.** Simpler, with nothing to store. But an `'all'`
  key may restore staging data into an ephemeral cluster, and does today.
- **A column for the key's environment.** Only the restore reads it, and `resolved_config` already carries the restore.

## Consequences

- A key with `deployments:create` and no `snapshots:create` now gets 403 for a deploy that restores, and for a redeploy
  of one. Give the key `snapshots:create` if it must do this. `deployments:*` does not include it.
- `SnapshotService.list` takes `key_environment`, with no default. The snapshots list and "latest" use one filter.
- If the scope of a key changes after a deploy was requested, that deploy keeps the scope it had.

## What pins it

- `tests/api/test_restore_scope.py` — a scoped and an `'all'` key, a chosen and a latest snapshot, for preset deploy,
  redeploy and retrigger; the permission; and an audit without `key_environment`.
- `tests/engine/steps/test_deploy_restore_steps.py::test_restore_from_latest_lists_with_the_requesting_key_environment`
