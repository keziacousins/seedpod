---
title: DR-0066 — a snapshot or a restore that fails says so
type: decision
status: proposal
created: 2026-12-22
updated: 2026-12-22
---

# DR-0066: a snapshot or a restore that fails says so

**Status: PROPOSAL — not yet reviewed by Kezia.** Amends DR-0030: a restore
whose result is not known is now in the restore history, and a restore has more reasons to be refused.

## Context

Snapshots and restores reported success, or nothing, in cases where they had failed. Each was shown with a test:

- A database type with no restore command got an empty command. The shell runs that and exits 0, so it was "restored".
- The profile's own `restore_command` was never read by a restore.
- A restore ran on a cluster in any state, and while a deployment or a destroy ran on it.
- A create that failed left its files, with no row to find them by. On an unreachable cluster it answered a plain 500.
- An empty dump was stored as a good one.
- A restore whose command failed did not name the database in `services_failed`.
- A restore that timed out left no trace, although it may have replaced data.
- A snapshot could be deleted while a restore read it, or while a deployment waited to restore it.

## Decision

**1. The command of a restore comes from the target's profile.** If the service there has a `restore_command`, that is
used. If not, the default for the type of the dump is used. With neither, the restore is refused before anything is
written, and the message names the databases (400). The other databases can still be restored by name.

**2. A restore that somebody asks for needs an `active` cluster with no active run.** If not, it is refused with 409.
The step `deploy.restore_snapshot` passes the id of its own run. That run holds the cluster, so it is not refused.

**3. Unknown is recorded as unknown.** When the cluster is lost after a restore command was sent, the attempt goes in
the restore history and the request still answers 503. `GET /api/snapshots/clusters/{id}/restore-history` gives it the
status `unknown`. When the cluster is lost before any command was sent, nothing happened and nothing is recorded, as
DR-0030's tests say.

The `workflow_runs` table has no status for this. The row holds `failed` with `error.kind = "unreachable"`, and the
restore history reads the kind. `GET /api/workflows` shows the stored status, with a message that says that Seedpod
cannot tell.

**4. A create is all or nothing.** Every failure removes the files. An empty dump is a failure. An unreachable cluster
is 503.

**5. A snapshot in use is not deleted.** The answer is 409 while a restore reads it, or while a deployment that is
`new`, `pending` or `deploying` names it. A deployment that asks for the latest snapshot that matches names none, and
takes another one.

## Options not taken

- **A new status `unknown` in `workflow_runs`.** It rebuilds the table, and every reader of a run's status must learn a
  status that the engine never sets.
- **Restore the databases that have a command and report the others as failed.** The data would be half replaced for a
  fault that is known before the start.
- **Make a restore a real workflow run.** It would close the gap named below. It is a larger change.

## Consequences

- A deployment that restores a snapshot with a database that has no restore command now fails. Before, it went on
  without that data.
- The snapshot before a destroy still never stops the destroy. A profile that has one database with an empty dump now
  gets no snapshot at all, as it already did when one database had no running pod.
- A restore through the API is still not a run. The check is made when it starts. A deployment, a destroy or a second
  restore that starts later is not held back.

## What pins it

- `tests/api/test_snapshots.py` — each point above, through the real app and a scripted `kubectl` transport.
- `tests/engine/steps/test_deploy_restore_steps.py` — the step passes its run's id.
