---
title: DR-0067 — a rejected deployment creates no cluster
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
---

# DR-0067: a rejected deployment creates no cluster

**Status: ACTIVE.** Replaces one phrase of DR-0025 decision 1 ("cluster still born"). Differs from v1 on purpose.

## Context

Before a deployment starts, seedpod loads the profile and the secrets, finds the images and renders the manifests. If the
profile could not be loaded, nothing was created. If a later part failed, for example because an image did not exist, the
deployment was rejected but a new cluster was still created. It ran with nothing on it until its TTL ended, and on a cloud
provider it cost money. Each new attempt could create another one.

This was a port of v1, which made the cluster first and looked for the images after that. v2 looks first, so nothing
needs the cluster at that point.

## Decision

**1. A new cluster is created only when all of the preparation has worked.** Any failure in it gives the answer that a
missing profile already gave: HTTP 200, `status: manifest_resolution_failed`, `cluster_id: null`.

**2. Then there is no deployment record.** `deployments.cluster_id` cannot be null. The `deployment_id` in the answer
belongs to no deployment, as before for a missing profile. `message` says why, and the server logs a warning with the
repository, the branch and the reason.

**3. With an active cluster nothing changes.** The rejected deployment is recorded on it, with its reason.

## Options not taken

- **Record the deployment without a cluster.** The Deployments page would then show the rejection. It needs a migration
  that rebuilds the table, and a deployment without a cluster in the core, the API and the UI. Worth doing if people miss
  the record.
- **Create the cluster and destroy it at once.** It still costs money, and it can fail halfway.

## Consequences

- A rejection from a CI job shows in the job's answer and in the server log, and no longer on the Deployments page. A job
  that ignores `status` does not notice it.
- `provider_host` profiles are not affected: their manifests are deferred, which is not a failure (DR-0025 erratum E2).

## What pins it

- `tests/api/test_preset_faults.py::test_a_deploy_with_a_missing_image_creates_no_cluster` — a preset.
- `tests/api/test_version_update.py::test_manifest_resolution_failed_is_200_with_deployment_id` — a rule.
- `tests/app/test_services_deployment.py::test_image_resolution_failure_with_valid_profile_creates_nothing` — also with
  an active cluster.
