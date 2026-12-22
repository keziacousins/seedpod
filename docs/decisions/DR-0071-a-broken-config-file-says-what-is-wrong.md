---
title: DR-0071 — a broken config file says what is wrong
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
---

# DR-0071: a broken config file says what is wrong

**Status: ACTIVE.** Makes the "fail-fast" load of `deployment-rules.yml` (seam D, step 4) stricter than v1.

## Context

People edit `config/deployment-rules.yml` and `config/deployment-profiles/` by hand. Some mistakes in them gave a 500 with
no reason:

- One profile file that could not be used hid the list of all profiles.
- A reload took an empty `config:` or `defaults:`, and then the rules could not be read until the file was corrected.
- A rule that was not a map, or a file that was not UTF-8, gave a 500 on reload.

A file with two rules of one name was accepted. Enable and disable find a rule by its name, so they changed both.

## Decision

**1. An unusable profile file hides only itself.** `GET /api/config/deployment-profiles` lists the others as before, and
has `broken`, a map from the name to the reason. The detail of such a profile is a 422 with the reason. "Unusable" means
that no deployment can read it: not YAML, not UTF-8, not a map, a service that is not a map, or bad
`environment_variables`. A profile with a strategy that v2 does not support can be read, so it is in the normal list.

**2. In the rules file, a key with nothing after it means nothing.** This is for `rules`, `defaults`, each part of
`defaults`, and the `config` of a rule.

**3. All else that is wrong is refused at load, with the reason.** A reload gives a 400 and the current rules stay. This
now includes a pattern that is not text, such as `branch_pattern: 1.0` without quotes. It was accepted, and then each
update that came to the rule gave a 500.

**4. Two rules of one name are refused at load.** Names are compared as text, as in the address of enable and disable.

**5. A rejected deployment says why, also with an active cluster.** `POST /api/version-update` gave the text "Matched rule
..." in that case. DR-0067 had corrected only the case with no cluster.

## Consequences

- The server also loads the rules when it starts. With two rules of one name, or a pattern that is not text, it does not
  start after the upgrade, and the error says which rule. Look at the rules file before you upgrade.

## What pins it

- `tests/api/test_config_faults.py` — decisions 1 to 4.
- `tests/app/test_services_deployment.py::test_image_resolution_failure_with_valid_profile_creates_nothing` — decision 5.
