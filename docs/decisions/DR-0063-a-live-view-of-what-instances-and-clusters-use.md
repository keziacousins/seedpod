---
title: DR-0063 — seedpod reads what each instance and cluster uses, and shows it live
type: decision
status: active
created: 2026-12-21
updated: 2026-12-22
---

# DR-0063: a live view of what instances and clusters use

**Status: ACTIVE — accepted by Kezia, 2026-12-21.**

## Context

Seedpod knows what it made, but not how busy it is. On 2026-12-21, six crew worker nodes ran at once. To see how
busy they were, an operator logged in to each one by hand. Four used almost no CPU, and two waited idle while they
cost money. Earlier that day, one node ran out of memory and stopped answering for more than five minutes. Nothing
showed this until a process was killed.

What exists:

- **Instances** have no source of metrics. DigitalOcean's monitoring API returns nothing for them, because the
  images do not run its agent. It also has no swap figures and no data for tart.
- **Clusters** have all of it. The kubelet's summary API, `/api/v1/nodes/<node>/proxy/stats/summary`, gives CPU,
  memory and swap for the node, and for each pod and container. On a k3s 1.36 cluster, one call per node returned
  this for 20 pods. k3s also runs metrics-server.
- **Seedpod** already holds the SSH key and the pinned host keys of every instance (DR-0055), and the kubeconfig
  of every cluster. It has a timed loop for cluster health (`runtime/health.py`), an SSE hub, and pages for
  instances, clusters, pods and containers that show no figures.

## Decision

**1. A collector in `seedpod/runtime/`.** One loop reads every `active` instance and cluster, every 15 seconds by
default. The setting is the environment variable `SEEDPOD_METRICS_INTERVAL_SECONDS`, read by
`AppConfig.from_env()` into `AppConfig.metrics_interval_seconds`, as for every other setting of seedpod. There is
no `metrics` section in a config file. `0` turns the collector off. A value that is not a number, is negative, or is
above 0 and below 5 stops startup. Like the reconciler and the health loop, the collector runs only when
`SEEDPOD_BACKGROUND_TASKS` is on. It does the IO with no transaction open, as the health loop does (DR-0008). Each
read has its own timeout. A read that fails is shown as "no data", and changes no state: metrics never trigger a
transition, compensation or retry. A failure is never shown as an absence.

**2. An instance is read over SSH.** One fixed command with no input reads `/proc/loadavg`, `/proc/stat`,
`/proc/meminfo`, `/proc/pressure/memory` and `df` of `/`. It runs as the template's `ssh_user`, with seedpod's
key and the pinned host keys, and with no agent or port forwarding. Nothing is installed on the VM. It works on
DigitalOcean and tart.

**3. A cluster is read through the kubelet.** One `kubectl get --raw` of the summary API for each node, with the
kubeconfig seedpod holds. Nothing is installed in the cluster.

**4. New provider commands, not new loops in providers.** `ReadInstanceStats` (ssh-k3s plane) and
`ReadNodeStats` (kubectl plane) are one-shot commands. The collector calls them. Providers stay stateless
(DESIGN.md decision 5), and both commands join the conformance suite.

**5. The answer is untrusted.** An agent on an instance has root through sudo. It can make the VM report any
figures. The parser takes numbers only, with fixed fields, a size cap and bounds. A bad answer is "no data".
False figures can mislead the view, but they cannot change seedpod's state, and nothing acts on them.

**6. Memory only, for an hour.** The collector keeps the last hour of each series in memory. Nothing is written
to the database. A restart loses the history, which is acceptable for a live view. Six instances and a few
clusters at 15 seconds are a few thousand points.

**7. Read through the existing permissions.** `GET /api/metrics` answers with the instances the key may read
(`instances:read`, its own instances, DR-0055) and the clusters it may read (`clusters:read`, its environment).
There is no new permission. The view does not use the SSE hub: the hub scopes by environment only (DR-0010), and an
instance is visible only to its own key. The UI asks again every 15 seconds.

**8. The UI.** One overview page shows every instance and cluster the key can see: CPU, memory, swap and memory
pressure, with a small line for the last hour. The instance, cluster, pod and container pages show the same
figures for that one item. The charts are inline SVG, so the UI gets no new package.

## Consequences

- An operator sees an idle node, a full one, or one that swaps, within 15 seconds and without logging in.
- Each active instance gets one short SSH connection every 15 seconds, and each cluster node one API call.
- Seedpod uses some more memory and CPU on its host.
- An instance whose SSH access is blocked, for example by a firewall that leaves out seedpod's address, shows "no
  data".
- A crew session with a seedpod key can read the figures of its own instances, for example to choose a node or
  to destroy an idle one.

## Note, 2026-12-22: the host keys were never recorded

Decision 2 says the read uses "the pinned host keys". In 2.4.0 nothing wrote them to the row. The provision
workflows passed `trust_host.known_hosts` to `instance.boot` and dropped it, and the birth row has none. So the
collector showed "no data" for every instance. Its tests always gave it a row with keys, so none failed.

Fixed in 2.4.1, with no change to the decisions above:

- `InstanceProvisioned` has a required field `known_hosts`. The provision outcome of both instance workflows
  fills it from `trust_host.known_hosts`. The machine records it on `InstanceRecord`, and `persist` writes it
  with `COALESCE`, so a later write never blanks it. It goes through `Dispatcher.apply()` like every other state.
- Empty keys do not fail the instance, as an empty address does. The instance has an address and ids, so it can be
  reached and destroyed, and it was `active` before the field existed. Nothing is recorded, and the collector shows
  "no data". Failing it would hide a working VM.
- A workflow file from 2.4.0 is refused at startup. The workflow check (V8) now also refuses an outcome or
  `emit` payload that leaves out a field its event requires. This is a stricter check, not new grammar.
- The audit row of `InstanceProvisioned` now holds the keys in `context` (DR-0007). They are public keys, and no
  response carries `context`.
- Instances that were `active` at the upgrade keep an empty value. They show "no data" until they are replaced.
  There is no backfill.
- A test now provisions through the shipped workflows and reads the instance with the collector.

## Not decided here

- Keeping history across restarts, or for longer than an hour.
- Alerts, such as for an instance that is idle for an hour or one that swaps.
- Export to Prometheus or another system.
- Figures for each process on an instance.
