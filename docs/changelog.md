---
title: Changelog — what each seedpod release changes, and the config changes it needs
type: reference
status: active
created: 2026-11-29
updated: 2026-12-21
---

# Changelog

Releases follow semver (DR-0060). The public surface is the HTTP API, seedpodctl, and the config
repository's format. Each entry has a **Config changes** section: start an upgrade there.

## 2.3.0 — 2026-12-21

DigitalOcean sometimes stops offering a droplet size in a region for some hours. A create then fails at once
with a 422. Since this release, a size can name equivalents, and seedpod uses one when the first is refused
(DR-0061).

### Added
- A DigitalOcean `node_size_mapping` entry can be a list of sizes. The first is the preferred size. If
  DigitalOcean refuses it, seedpod tries the next sizes in order. It skips a size that is smaller than the
  preferred size or than what was asked for, is not available in the region, or costs more than the limit.
  A single string still works.
- `size_fallback.max_price_increase_percent` in `config/providers/digitalocean.yml` is that limit. The
  default is `0`: only an equal or lower price.
- An instance template size can have `equivalents`, each with its own `provider_size` and `hourly_price`.
  Seedpod refuses a template at startup if an equivalent costs more than the limit. The error names the
  file and the size.
- A create that uses an equivalent emits a `size-substituted` progress event with both sizes and both
  prices. The workflow run shows it.
- The size used is recorded. A cluster has it in `provider_config.size`. An instance has it in the new
  `provider_size` column, and `hourly_price` is then the price of that size, taken from the template.
- A create whose preferred size is accepted makes no extra request. A refused one makes one more request,
  `GET /v2/sizes`, and one more `POST` for each size it tries.

### Changed
- Instance admission counts the highest `hourly_price` among a size and its equivalents. After the create,
  the API, `seedpodctl` and later limit checks show and use the price of the size that was made.
- `"4,16"` in `config/providers/digitalocean.yml` is now `s-4vcpu-16gb-amd`. It was `c-4`, which has 8 GB.
  `"4,8"` is now the list of three sizes below.
- Migration `0009_instance_provider_size.sql` adds a nullable `instances.provider_size` column. It runs at
  startup. A row from before it, and a tart instance, have no size, and keep their price.
- `size_fallback` or a `node_size_mapping` entry that is not valid stops startup, and the error names the
  file.

### Config changes
- **Workflows: update them before the restart.** Copy `provision-digitalocean.yml`,
  `provision-instance-digitalocean.yml` and `provision-instance-tart.yml` from the release's
  `config/workflows`. Seedpod checks every workflow against its verbs at startup. The two instance files
  from before 2.3.0 are refused, because `instance.create` now requires `equivalents` and `size_prices`.
  `provision-digitalocean.yml` from before 2.3.0 still starts, but then no cluster records its size.
  In the instance files, the `create` step becomes:

  ```yaml
  - id: create
    uses: instance.create
    with: {provider: {from: spec.provider}, instance_id: {from: run.instance_id}, slug: {from: spec.slug},
           image: {from: spec.image}, vcpu: {from: spec.vcpu}, memory_mb: {from: spec.memory_mb},
           disk_gb: {from: spec.disk_gb},
           provider_size: {from: spec.provider_size}, region: {from: spec.region},
           equivalents: {from: spec.equivalents}, size_prices: {from: spec.size_prices}}
    timeout_seconds: 120
    emit:
      event: InstanceResourcesAllocated
      payload: {resource_ids: {from: create.resource_ids}, provider_size: {from: create.provider_size},
                hourly_price: {from: create.hourly_price}}
  ```

  In `provision-digitalocean.yml`, the `create` step's `emit` becomes:

  ```yaml
      emit:
        event: InfraAllocated
        payload: {resource_ids: {from: create.resource_ids}, provider_size: {from: create.provider_size}}
  ```
- Optional. To use equivalents for clusters, put a list in `config/providers/digitalocean.yml`, and set a
  limit if you accept a dearer size. Without `size_fallback`, only a size at the same price or less is used:

  ```yaml
  node_size_mapping:
    "4,8": [s-4vcpu-8gb, s-4vcpu-8gb-amd, s-4vcpu-8gb-intel]
    "4,16": "s-4vcpu-16gb-amd"
  size_fallback:
    max_price_increase_percent: 20   # $48 -> $56 is +16.7 %
  ```
- Optional. To use equivalents for instances, add them to a DigitalOcean template in
  `config/instance-templates/`. The template needs `hourly_price` on the size, and a price on each
  equivalent. The limit above applies at startup:

  ```yaml
  sizes:
    large: {vcpu: 4, memory_mb: 8192, provider_size: s-4vcpu-8gb, hourly_price: 0.07143,
            equivalents: [{provider_size: s-4vcpu-8gb-amd, hourly_price: 0.08333}]}
  ```
- Your deployment's own copy of `config/providers/digitalocean.yml` keeps its old `"4,16": "c-4"` until you
  change it.

## 2.2.0 — 2026-12-04

### Added
- `instances get`, `create` and `list` return a `login` block: the user, the address, a ready
  `ssh` command, and the tailnet name when the VM joined the tailnet. They also return
  `secrets_dir`, the directory on the VM that holds the named secrets.
- `GET /api/instance-guide` and `seedpodctl instances guide`: how to create, log in to and use an
  instance, and how to load its secrets. Seedpod serves it, so agents of every project can read it.
- Templates may set `description` (shown by `instances templates`) and `login_user` (default
  `agent`).

### Config changes
- None. `description` and `login_user` are optional.

## 2.1.0 — 2026-11-29

The first tagged release.

### Added
- Releases are versioned and tagged (DR-0060). `pyproject.toml` holds the only version. The health
  endpoint and `seedpodctl --version` report it.
- Seedpod checks every workflow against its verbs at startup. A stale workflow stops startup and
  names the file.

### Changed
- `scripts/build_release.py` builds a release only from a commit tagged `v{version}`, and the
  release id is the version (`2.1.0`). `--untagged` makes a development build named
  `{version}+{sha}`.

### Config changes
- None.

## 2.0.0 — 2026-11-29 (release `2.0.0a0+46c49b95`, not tagged)

Counted as 2.0.0 by DR-0060 decision 6. It is what ran on minimax before versions moved. Changes
since the instance work began:

### Added
- Bare VM instances (DR-0055), on tart and DigitalOcean (DR-0056).
- Boot secrets by name, delivered on stdin at boot. The tailnet key is used to join, then
  discarded (DR-0057, DR-0059).
- Project environments from `config/environments.yml`, and `GET /api/environments`. The UI reads
  its environment list from it.
- `seedpodctl instances create --secret NAME` and `seedpodctl instances templates`.

### Config changes
- `workflows/provision-instance-*.yml`: `instance.boot` takes `instance_id`. Copy both files from
  the release.
- Add `environments.yml` with the project environment names.
- Templates may set `environment` and `secrets`. A template with secrets must set `environment`.
