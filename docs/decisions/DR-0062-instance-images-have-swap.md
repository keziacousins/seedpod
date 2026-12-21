---
title: DR-0062 — instance images have 4 GB of swap, and boot secrets stay out of it
type: decision
status: active
created: 2026-12-21
updated: 2026-12-21
---

# DR-0062: instance images have swap

**Status: ACTIVE — decided by Kezia, 2026-12-21.** It adds to DR-0057 decision 2 (the base layer) and
DR-0059 (boot secrets stay off disk).

## Context

On 2026-12-21 an instance with 8 GB of memory and no swap ran a project's checks and used all of its
memory. It did not answer for more than five minutes. Then the kernel killed a process.

With no swap, the kernel can only free memory by dropping file pages, and these include the code of the
programs that run. It then reads them again and again, and the machine stops answering. Many pages of a
development tool are written once and not used again. They stay in memory because there is no other place
for them.

The usual advice for production nodes is no swap. An instance is a work machine, not a cluster node.

## Decision

**1. The base image gives each VM a 4 GB swap file, with `vm.swappiness=10`.** The long-lived development
machines have the same settings. The low value means that the kernel swaps under pressure, not before.

**2. The file is made at the first boot, not in the image.** `seedpod-swap.service` makes it with
`fallocate`. The snapshot does not grow. A disk that would have less than 8 GB left gets no swap, and the
service says so. A failure of the service does not stop the boot.

**3. Boot secrets are never swapped.** `/run/seedpod/secrets` is now a `tmpfs` of its own, mounted with
`noswap`. Before, it was a directory on `/run`, and the pages of `/run` can be swapped. If the mount fails,
the boot fails.

## Consequences

- A burst of memory makes a VM slower before it makes it fail. Swap is not more memory: a VM whose working
  set is too large still needs a larger size.
- A process that holds a secret in its own memory can have that page swapped to the VM's disk. The disk is
  destroyed with the VM. The swap is not encrypted, because an encrypted swap file goes through a loop
  device, which can stall when memory is short.
- The payload in `/run/seedpod-boot` (DR-0059 decision 1) exists for some seconds at boot, when memory is
  free. It keeps its place on `/run`.
- `noswap` needs Linux 6.4. Ubuntu 24.04 has 6.8.
- Existing images do not change. Each project image must be built again on the new base.

## Not decided here

- Swap on the k3s nodes of clusters.
