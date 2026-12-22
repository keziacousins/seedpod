---
title: DR-0070 — a workflow run shows its steps, and only listed values
type: decision
status: proposal
created: 2026-12-22
updated: 2026-12-22
---

# DR-0070: a workflow run shows its steps, and only listed values

**Status: PROPOSAL — not yet reviewed by Kezia.** Adds two class variables to the `Step` contract (Seam B §2.1).
Environments follow DR-0054 and DR-0055.

## Context

`GET /api/workflows` sends runs without their steps, so a person cannot see where a run is, or what a step was given.
The steps are in the `workflow_steps` table. Two things make them hard to send:

- **Secrets.** Only the `SecretStr` fields of `params` and `output` are encrypted. The rest is plain text, and it holds
  whole manifests (Kubernetes Secrets, environment variables), host keys, key paths and profiles.
- **Steps that have not started have no row.** They are only in the workflow file.

## Decision

**1. `GET /api/workflows/{run_id}` sends one run with its steps.** It needs `workflows:read`. A run that the key's
environment does not admit is 404, the same answer as a run that is not there. `GET /api/workflows` does not change.

**2. A value is hidden unless the verb lists its field.** `Step.shown_params` and `Step.shown_output` name the fields
whose value may be sent. Both are empty by default. Every other field is sent as its name with `hidden: true`. A stored
secret is never decrypted for this. `notes` are not sent.

**3. Only plain fields can be listed**: a scalar, or a list or map of scalars, that can never hold a secret. When in
doubt, the field stays hidden. A useful part of a hidden field, such as the number of waves, is not sent either.

**4. The steps come from the workflow file, and the state from the rows.** The order is that of the file, with loops
round by round. The rounds come from the output of the step that the loop reads. Until that is there, each step of the
loop is sent once, with `repeats: true`.

**5. If the file has another version than the run, only the rows are sent**, by start time, with
`definition_matches: false`. A verb that no longer exists shows no values.

## Options not taken

- **Hide what looks like a secret, and send the rest.** A new field, or a manifest of a new form, would be sent until
  somebody noticed.
- **Mark the fields in the pydantic models.** One model can serve two verbs, and the list is easier to review next to
  the verb.
- **Store the workflow file with each run.** Older runs would then show steps that had not started. It needs a
  migration, for runs that have in most cases ended.

## Consequences

- A new verb shows only names until somebody lists its fields.
- A key with `workflows:read` now sees addresses, slugs and provider ids. It sees them for the instances of other keys
  too, because the list of runs has never looked at the owner of an instance.
- The error of a step is sent as it is stored, as the error of a run is today. It can hold what `kubectl` or `ssh`
  printed. The parts of a manifest that `kubectl` is known to print are cut out before the error is stored. An error
  stored before this change still has them.

## What pins it

- `tests/engine/test_verb_conventions.py` — every listed field of the real registry exists and has a plain type, and no
  other field of any verb reaches the answer.
- `tests/engine/test_run_steps.py` — the pure function: order, loops, versions, retry, timeout and gate.
- `tests/conformance/test_kubectl_smoke.py` — the messages of `kubectl` that hold part of a manifest.
- `tests/api/test_workflow_steps.py` — real runs through the real app, with made-up secrets in a manifest, a kubeconfig
  and a boot payload. None is in the answer.
