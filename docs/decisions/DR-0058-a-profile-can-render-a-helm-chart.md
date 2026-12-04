---
title: DR-0058 — a profile can render a Helm chart, and seedpod still applies it
type: decision
status: proposal
created: 2026-11-28
updated: 2026-11-28
---

# DR-0058: a profile can render a Helm chart

**Status: PROPOSAL — drafted 2026-11-28 from Exampleco's requirements. Not yet agreed with Kezia.**
It depends on a contract that the chart's authors are writing (decision 9).

## Context

Exampleco will run production and a long-lived staging environment on a managed cloud. OpenTofu
builds that cloud. Argo CD deploys the application there from a Helm chart. Seedpod does not deploy
to those environments, and it does not create cloud resources. Seedpod stays the tool for throwaway
dev and integration stacks.

Soon the application will have two descriptions: about 45 Jinja templates in
`config/manifest-templates/`, and soon a Helm chart. Two descriptions drift. Exampleco wants one
description, the chart, for both tools. So seedpod must deploy a stack from the chart.

What seedpod does today, and must keep:

- `ManifestResolver` resolves each service's image, then renders the templates. It renders again
  at deploy time with the same images when the hostname was not known at decision time (DR-0025).
- It writes one `Secret` for each service from the secret store (DR-0051).
- `deploy.plan_waves` puts each document in a wave by service name (DR-0029). Seedpod applies the
  waves in order and waits for each one.
- A restore attaches to the wave that holds the profile's `persistence:` services.

## Decision

**1. A profile picks its renderer.** A profile gains `renderer: jinja | helm`. The default is
`jinja`, so every profile today is unchanged. A `helm` profile has a `chart:` block and no
`manifests_dir`.

**2. The chart is a packaged chart in an OCI registry.**

```yaml
renderer: helm
chart:
  ref: oci://ghcr.io/exampleco/charts/app
  version: 1.4.0
```

Seedpod pulls the chart and records its digest in the deployment audit. The deploy-time render uses
that digest, not the version, so both renders use the same chart. A chart from a git commit is not
part of this decision.

**3. Seedpod renders with `helm template` and applies the output itself.** It never runs
`helm install` or `helm upgrade`. There is no Helm release on the cluster. Seedpod keeps its own
apply, waves, readiness checks and rollback. The `helm` call does IO, so it lives in `services/`,
next to the Jinja loader. `core/` only parses the output, as today.

- The render has no cluster access. A chart that uses `lookup` gets nothing.
- The render must be deterministic. A chart that uses `randAlphaNum`, `uuidv4`, `now` or similar
  fails the render check (decision 8).
- The Helm version is pinned in the seedpod image, as k3s is pinned (DR-0052).

**4. Values: the profile's block passes through, and seedpod adds its own under `seedpod:`.**

```yaml
values:
  api:
    replicas: 1
```

Seedpod passes `values:` to Helm as it is. It knows nothing about the chart's own values. Seedpod
then sets one reserved key, `seedpod`, with what only seedpod knows:

- `seedpod.images.<service>`: the image that seedpod resolved for each service.
- `seedpod.clusterHostname`: the cluster hostname, or empty when it is deferred.
- `seedpod.secrets.<secret name>.checksum`: see decision 6.
- `seedpod.imagePullSecret`: the name of the registry `Secret` that seedpod writes.

A profile that sets `values.seedpod` is refused. The chart reads image tags only from
`seedpod.images` on a seedpod stack, so image resolution works as it does today.

**5. Waves come from Argo CD's annotation.** For a `helm` profile, `deploy.plan_waves` reads
`argocd.argoproj.io/sync-wave` on each document. It does not use the service-name matcher. A
document without the annotation is in wave 0, as in Argo CD. Waves are applied in ascending order.
The chart uses wave 1 for datastores, wave 2 for migration Jobs and wave 3 for applications, as in
DR-0029.

- Readiness for each wave is the same as today: Deployments by rollout, Jobs by completion.
- A document with a `helm.sh/hook` or `argocd.argoproj.io/hook` annotation is refused. Hooks run
  differently in each tool. Waves are the one ordering both tools read the same way.
- The annotation value must be an integer. Any other value fails the render check.

**6. Secrets: the profile names each Secret, and seedpod writes it.**

```yaml
chart_secrets:
  app-api-secrets: [database_password, jwt_signing_key]
  app-db-secrets: [database_password]
```

The chart refers to these `Secret` names and keys. Before wave 0, seedpod writes each `Secret` from
the secret store, with `data` and base64 values (DR-0051). On the cloud, External Secrets creates the
same names. One chart value picks which. The chart does not create these Secrets on a seedpod stack.

A `secretKeyRef` does not roll a pod when the value changes (DR-0051, Context). So seedpod gives the
chart a checksum of each `Secret`'s content in `seedpod.secrets.<name>.checksum`. The chart puts it
in the pod template as an annotation. A new value changes the pod template, and the workload rolls.
DR-0051's key suffix is not used for `helm` profiles.

`secret_requirements.py` reads the required names from `chart_secrets`, because it cannot scan a
chart for `secrets.*`.

**7. Snapshots keep the profile's `persistence:` block.** A snapshot needs the store type, database
and user. A label cannot carry them. So a `helm` profile still lists its persistence services under
`services:`, as today. Each listed name must match a document in the rendered output by the
existing three-heuristic matcher, or the render check fails. The restore attaches to the wave that
holds those documents.

**8. The render check runs on the Helm output.** It runs every check it runs today. It also fails on:
two renders with the same inputs that differ, a hook annotation, a sync-wave value that is not an
integer, a `chart_secrets` name that no document refers to, and a persistence service that matches no
document.

**9. The contract.** The chart's README states what both sides rely on: the annotations and labels
seedpod reads, the `seedpod.*` values, the `Secret` names and the value that picks the secret mode.
Kezia agrees it before either side builds. A change to it is a change to this DR.

**10. Migration, one profile at a time.**

1. Build decisions 1–8. Jinja profiles do not change.
2. Convert one throwaway profile. Render it both ways and compare the documents.
3. Run a stack from it through the acceptance journey test.
4. Convert the other profiles.
5. Delete the Jinja templates for the converted profiles.

Seedpod keeps the Jinja renderer. Other users of seedpod may still use it.

## Consequences

- No new step verb and no change to the workflow grammar. The renderer is profile data, read by the
  resolver and by `deploy.load_audit`.
- `ManifestProfile` and the profile schema gain `renderer`, `chart`, `values` and `chart_secrets`.
  `DeploymentProfile` gains the wave source.
- The deployment audit gains the chart reference, version and digest.
- The seedpod image gains a pinned `helm` binary. Seedpod needs read access to the chart registry.
- A chart pull is a network call at decision time. A failed pull is a transient error. A missing
  version is permanent.
- The deferred-hostname render (DR-0025) works with Helm: seedpod renders again with the same digest,
  images and secrets, and a new `seedpod.clusterHostname`.
- Two tests must be pinned: a document without a sync-wave annotation lands in wave 0, and a changed
  secret value changes the pod template.

## Not decided here

- **A chart from a git commit or a local path**, for testing a chart change before it is published.
- **Labels in place of `persistence:`**, if the snapshot settings move into the chart.
- **Persistent volumes on stacks**, which now belong in the chart's design.
- **Larger on-demand instances** for heavy tests. That is a template change under DR-0057.
