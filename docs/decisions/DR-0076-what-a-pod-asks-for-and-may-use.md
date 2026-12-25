---
title: DR-0076 — the UI shows what a pod asks for and may use
type: decision
status: proposal
created: 2026-12-25
updated: 2026-12-25
---

# DR-0076: the UI shows what a pod asks for and may use

**Status: PROPOSAL.**

## Context

The UI shows the CPU and memory that a pod uses (DR-0063). It does not show the pod's requests and limits. So nobody
can see that a pod is close to the limit at which it is killed, or that a cluster is larger than its pods need.

`kubectl get pods -o json` and `kubectl get nodes -o json` already hold these amounts. Seedpod reads both and drops
them.

## Decision

**1. Two fields, `requests` and `limits`,** on each pod in the list, on the pod's detail and on each of its containers:
`{cpu_millicores, memory_bytes}`. No new call to the cluster, and nothing is stored.

**2. "Not set" and "cannot be read" stay apart.** An amount that is not set is `null`. If an amount cannot be read, the
whole `requests` or `limits` is `null`, and the UI says nothing about it. It must never say "no limit" when it does not
know. Kubernetes takes 0 as "not set", and so does Seedpod.

**3. The amounts of a pod.** The request is what the scheduler reserves: the sum of the containers and sidecars, or
what the init containers need if that is more, plus the pod's overhead. The limit is what the running pod may use: the
sum of the containers and sidecars. If one of them has no limit, the pod has none. An amount that is set on the pod
itself replaces the sum.

**4. `allocatable` on a cluster** in `GET /api/metrics?cluster=`: what its nodes together can give to pods. It is one
sum, not a figure for each node, because the readings of a node that left are held for an hour. It is `null` when a
node does not say. A pass that fails leaves it as it was.

**5. Only memory gets a colour,** at 75 and 90 percent of its limit. A container that reaches its memory limit is
killed. One that reaches its CPU limit is only slowed.

The parser is `seedpod/core/resources.py`. It is pure, and it does not raise on its input.

## Options not taken

- **Store the amounts with the readings.** They change only when a pod is replaced, and the pod list has them.
- **Add up the pods on the server.** The page has the pod list already.
- **Temporary disk space, GPUs and the size of volumes.** Few pods ask for the first two. The last needs one more read
  of the cluster. They can come later.

## Consequences

- A pod with several containers can have one of them close to its limit while the pod as a whole is not. The page of the
  pod shows each container.
- The line of a pod with a high limit is flat, because the drawing makes room for the limit.
