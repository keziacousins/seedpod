---
title: Changelog — what each seedpod release changes, and the config changes it needs
type: reference
status: active
created: 2026-11-29
updated: 2026-12-25
---

# Changelog

Releases follow semver (DR-0060). The public surface is the HTTP API, seedpodctl, and the config
repository's format. Each entry has a **Config changes** section: start an upgrade there.

## 3.3.0 — 2026-12-25

Pods show the CPU and memory that they ask for, and how close they are to their limits.

### Added
- A pod and its containers show the CPU and memory that they request, and their limits (DR-0076). Memory turns orange at
  75% of its limit, and red at 90%.
- A cluster shows what its pods request and use together, out of what its nodes can give to pods.
- `requests` and `limits` on pods and containers in `GET /api/clusters/{id}/pods` and the pod's detail, and
  `allocatable` on a cluster in `GET /api/metrics?cluster=`.

### Config changes
- None.

## 3.2.1 — 2026-12-24

An upgrade reaches the browser at once.

### Fixed
- After an upgrade, a browser could show the old UI for hours. The server now tells it to ask for the page each time,
  and an open page offers "Load new version" at the bottom of the nav. A file of an older UI is a 404, not the page.
- A page that a browser brought back could stay white, because its script was from before an upgrade or could not be
  read. It now loads itself again, or says "Seedpod did not load" with "Try again".

### Config changes
- None.

## 3.2.0 — 2026-12-24

Seedpod shows what each cluster and instance costs, and the size that it asked for and got (DR-0075).

### Added
- **A Costs page**: the cost of a month, by environment, repository or creator, with every machine in it. Only
  DigitalOcean machines have a cost, and only the machine itself: not snapshots, volumes or traffic.
- A cluster and an instance show the requested size, the size that was selected, the price and the cost so far.
- `GET /api/costs?month=`, and `node_size`, `billed`, `hourly_price`, `price_estimated` and `cost` on clusters and
  instances.
- `seedpod-bootstrap backfill-prices` gives the clusters made before this release an estimated price.

### Changed
- `hourly_price` is `null` for an instance on tart, kind or orbstack: those are not billed.
- The database gets new columns (migration `0010_costs`). Nothing is removed.

### Config changes
- If the config repository keeps its own `workflows/provision-digitalocean.yml` and
  `workflows/provision-instance-digitalocean.yml`, copy both from this release. The old files still load, but then a
  new cluster has no price, and a new instance has no selected size in figures.
- After the upgrade, run `seedpod-bootstrap backfill-prices --dry-run`, and then the same command without `--dry-run`.

## 3.1.1 — 2026-12-23

Small fixes to the UI.

### Changed
- The text of logs and code views is smaller and closer.

### Fixed
- On an iPad's home screen, a cluster or an instance opened with the browser's bar over it. The whole site is now the
  app. Remove Seedpod from the home screen and add it again: iPadOS reads this when the app is added.
- A pod that was replaced from outside Seedpod stayed in the list of pods. The list is now read again every 15 seconds,
  and at once when an open pod is gone.

### Config changes
- None.

## 3.1.0 — 2026-12-22

A container's log can be followed live, and the UI has changes after the first look at 3.0.0 on a real deployment.

### Added
- A pod's Logs tab follows the log: new lines appear by themselves. "Follow" turns it off (DR-0074).

### Changed
- In a list, every cell starts on the line of its row's name, and the first column stays in view when the list
  scrolls sideways.
- Copy, show and hide are icons.
- "Needs attention" in Fleet holds what is in a bad state or close to running out of memory. A busy CPU does not count.

### Fixed
- Copy failed when Seedpod was opened by plain http.
- A pod name from a URL is checked before it reaches `kubectl`.
- A cluster showed a cost of $0. Seedpod does not record the cost of a cluster, so it shows none.

### Config changes
- None.

## 3.0.0 — 2026-12-22

A new UI, and stricter checks of the rules file, keys and presets. It is a major version because it needs Python
3.15, refuses some rules files that 2.4.2 loads, and answers some API requests differently.

### Added
- **A new UI** (DR-0064). Every page has a new design in a light and a dark theme, and lists open in panels to the
  right. One Fleet list replaces the Clusters, Instances and Metrics pages. Old links redirect.
- `GET /api/workflows/{run_id}` gives one run with its steps, also those that have not started (DR-0070). A step's
  input or output value is sent only if its verb lists the field as safe.
- `GET /api/config/deployment-profiles` has a `broken` map, from the name of a profile that does not load to the
  reason. One broken file no longer hides the others (DR-0071).
- The `job_completed` and `job_failed` events have a `status`, which tells a cancelled run from a failed one.

### Changed
- **Python 3.15 is required** (DR-0041 erratum E5).
- **Restores** (DR-0068). A deploy or redeploy that restores data needs `snapshots:create`, and a key that admits
  the environment of the snapshot. `deployments:*` does not include that permission.
- **Snapshots** (DR-0066). A restore is refused with 400 if a database has no restore command, and with 409 if the
  cluster is not active or has an active run. A snapshot in use cannot be deleted (409). An empty dump fails the
  create. A restore whose result is not known has the status `unknown`.
- **API keys** (DR-0069). The last usable admin key cannot be revoked (409). A key with an empty name, an unknown
  permission or an expiry that is not positive is refused (422). `config:*` and `events:*` are unknown permissions.
- **Presets** (DR-0067). A deploy that is rejected because an image is missing creates no cluster. If there is no
  active cluster, there is also no deployment record: the answer says why. A time limit is 0 to 8760 hours.
- **Rules** (DR-0071). `global_ephemeral_enabled: false` stops only the updates that match the branch or tag of a
  `create_ephemeral` rule. A cluster from a rule with no time limit ends after `default_ttl_hours`, or 8 hours.
- **Event stream** (DR-0072). A key for one environment gets no events of runs in others. A stream ends when its key
  stops working, or when the reader is 100 events behind.
- A cluster that is rehabilitated has at least one hour (DR-0065). Before, one that had expired was destroyed again
  at once.

### Fixed
- A stop took 30 seconds while a browser tab was open.
- The undo of a failed run could be recorded as done while a machine or a DNS record was left (DR-0073). It is now
  recorded as failed if something may be left. On DigitalOcean, the undo of a create that ended before its ID was
  noted finds the droplet by its `cluster-uuid` tag and deletes it.
- A held image tag in a preset lost the name of the organisation, so the image was not found.
- An error of `kubectl apply` could store parts of a manifest. Errors stored before this release do not change.
- Several bad values gave a 500. They give a 422 or a 400 with the reason.
- `vite` and `opentelemetry-api` are updated for security.

### Config changes
- **Install Python 3.15 on the host first.** On a Mac that runs tart VMs, start seedpod from
  Terminal.app on the console: macOS keeps a detached Python 3.15 from the VMs (`docs/guides/tart-local-dev.md`).
- **`config/deployment-rules.yml`: remove `require_approval: true`.** No version read it, so it gave no approval step.
  3.0.0 does not start with it. 2.4.2 starts without it, so this can be done before the upgrade.
- 3.0.0 also does not start if two rules have one name, a pattern is not text (write `"1.0"`, not `1.0`), or
  `default_ttl_hours` is not valid.
- For a rule whose clusters must have no time limit, write `ttl_hours: 0`.
- A script that deploys with a restore needs a key with `snapshots:create`.
- No workflow file changes and no migration runs. To go back to 2.4.2, stop seedpod and install it.

## 2.4.2 — 2026-12-22

### Changed
- The Metrics page shows instances and clusters in one table, with a Type column. Instances come first.

### Config changes
- None.

## 2.4.1 — 2026-12-22

The metrics of 2.4.0 showed "no data" for every instance. The collector reads an instance over ssh against the
host keys pinned at provision (DR-0063), and nothing stored those keys on the instance. This release stores them.

### Fixed
- A provision now records the host keys that `trust_host` captured. `InstanceProvisioned` has a new required
  field, `known_hosts`. The machine records it on the instance, in the `known_hosts` column, which has existed
  since 0005. The write goes through `Dispatcher.apply()` like every other state change, and a later write never
  blanks it. No response carries the keys.
- Empty keys do not fail the instance. It has an address and ids, so it can be reached and destroyed, and it was
  `active` before. It stays `active`, nothing is recorded, and the collector shows "no data" for it.
- The collector now has a test that provisions through the shipped workflow files, then reads the instance. Its
  other tests gave it a row that already had keys, which is why 2.4.0 passed them.

### Changed
- The workflow check at startup (V8) now also refuses an outcome or `emit` payload that leaves out a field its
  event requires. Before, only a key that was not on the event was refused. A payload like that would have
  raised in the terminal step of a run, after the run had made its VM. It is a stricter check, not new grammar,
  and no shipped file fails it. A workflow file of your own that names an event is checked the same way: if it
  now fails, the error names the file, the outcome and the missing field.
- The audit row of an `InstanceProvisioned` now holds the host keys in `context`. They are public keys. The
  audit endpoint does not return `context`.

### Config changes
- **Workflows: copy two files just before the restart into 2.4.1.** Copy `provision-instance-digitalocean.yml`
  and `provision-instance-tart.yml` from the release's `config/workflows`. No other file changes: not the
  cluster workflows, a template, a profile or a provider file. In both files the `succeeded` outcome is now:

  ```yaml
  outcome:
    succeeded: {event: InstanceProvisioned,
                payload: {address: {from: vm.address}, resource_ids: {from: create.resource_ids},
                          known_hosts: {from: trust_host.known_hosts}}}
  ```

  If you keep your own copy of either file, add the `known_hosts` line to its `payload`.
- **If you do not copy them, seedpod 2.4.1 does not start.** It checks every workflow against its verbs and
  events at startup. The error names the file and the field, for example `provision-instance-tart: [V8]
  outcome.succeeded: payload lacks the field(s) event InstanceProvisioned requires: ['known_hosts']`. It does
  not start and then leave instances without keys.
- The reverse also holds: 2.4.0 refuses the new files, because its event has no `known_hosts`. To go back to
  2.4.0, stop seedpod, restore the two old files, and install 2.4.0. There is no migration and nothing to undo
  in the database. The keys that were recorded stay in the column, and 2.4.0 ignores them.
- **A provision that is running at the restart carries on.** It is adopted under the new file. If it had not
  yet captured the keys, `trust_host` runs and its keys are recorded. If it had, they are read from the stored
  step. A provision that was in the middle of `instance.boot` fails and is destroyed, as it did in every release.
- **Instances that are `active` at the upgrade keep an empty value.** There is no backfill. The collector shows
  "no data" for them until they are replaced. An instance that provisions after the restart has its keys.
- No migration runs.

## 2.4.0 — 2026-12-22

Seedpod now shows what each instance and cluster uses, live (DR-0063). Until now an operator had to log in to
each node to see how busy it was.

### Added
- A collector reads every `active` instance and cluster every 15 seconds. It keeps the last hour of each
  series in memory. It writes nothing to the database, and a restart loses the history.
- An instance is read over ssh, as the template's `ssh_user`, with seedpod's key and the host keys pinned at
  provision. The command is fixed and takes no input: it reads `/proc/loadavg`, `/proc/stat` (twice, a second
  apart, for the CPU), `/proc/meminfo`, `/proc/pressure/memory` and `df` of `/`. Nothing is installed on the
  VM. ssh runs in batch mode, with no agent and no forwarding.
- A cluster is read through the kubelet: one `kubectl get nodes` and one
  `kubectl get --raw /api/v1/nodes/<node>/proxy/stats/summary` for each node. That gives CPU, memory and swap
  for the node, and CPU, memory and swap for each pod and container. Nothing is installed in the cluster.
- `GET /api/metrics` gives the current figures and the hour's series. It shows the instances and clusters
  that `GET /api/instances` and `GET /api/clusters` show to the same key, without the destroyed ones. A key
  needs `instances:read` for the instances and `clusters:read` for the clusters, and there is no new
  permission. `?instance=<id or slug>` gives one instance: another key's instance is 404, as on
  `GET /api/instances/{id}`. `?cluster=<id or slug>` gives one cluster with its nodes, pods and containers,
  and `namespace` and `pod` narrow the pods to one.
- A Metrics page, linked from the top navigation, shows CPU, memory, swap and memory pressure with a line for
  the hour, for every instance and cluster the key can see. The instance, cluster, pod and container pages show
  the same figures for that one item. The page asks again every 15 seconds while it is visible. No new npm
  package: the lines are inline SVG.
- Two provider commands, `ReadInstanceStats` (ssh-k3s) and `ReadNodeStats` (kubectl), with conformance row C-27.
- `SubprocessRunner.run` takes an optional `max_output_bytes`. The two reads use it: a VM or a kubelet that writes more than 8 KiB (an instance), 1 MiB (a node list) or 4 MiB (a node summary) is killed at once, and its output is never held in memory. Over the limit is "no data". Every other command runs as before.

### Changed
- A read that fails, times out or returns something unusable is shown as "no data". It changes no state:
  no transition, no compensation, no retry. An answer from an instance is untrusted (a VM can report any
  figure), so it is read as numbers only, in fixed fields, under a size cap and inside bounds.
- An instance whose ssh access is blocked, for example by a firewall that leaves out seedpod's address, shows
  "no data".
- The instance read runs ssh with `-F /dev/null`, so no ssh config of seedpod's own host (a `ProxyCommand`, a `Match exec`) applies to it. No other ssh command changes.
- Pod and container series, whose number a cluster chooses, have their own share of memory: half of the series budget in all and a quarter for each cluster. A cluster with many pods or many Jobs cannot starve the series of instances, clusters and nodes. Series of pods that are gone are dropped first. `GET /api/metrics?cluster=<id>` gives pods and containers with current figures only; the hour's series of a pod comes with `&namespace=..&pod=..`.
- Each active instance gets one short ssh connection every 15 seconds, and each cluster node one API call.

### Config changes
- **None are required.** No workflow file in `config/workflows` changes, no migration runs, and no template,
  profile or provider file changes. To go back to 2.3.0, stop seedpod and install it. There is nothing to undo.
- New and optional: the environment variable `SEEDPOD_METRICS_INTERVAL_SECONDS`, the seconds between two reads.
  The default is `15`. `0` turns the collector off. A value that is not a number, is negative, or is above 0 and
  below 5 stops startup, and the error names the variable. The collector runs only when
  `SEEDPOD_BACKGROUND_TASKS` is on, like the reconciler and the health loop. `.env.example` lists it.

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
- **Workflows: update them just before the restart into 2.3.0.** 2.2.0 refuses to start with the new
  workflow files, or with a template that has `equivalents`. It starts with a size list in
  `node_size_mapping`, but cannot create a cluster of that size. So do not restart 2.2.0 after this step, and
  to go back to 2.2.0, restore the old config too. 2.2.0 also refuses a database that 2.3.0 has migrated.
  Stop seedpod and undo the migration first: `ALTER TABLE instances DROP COLUMN provider_size;
  PRAGMA user_version = 8;`. Copy `provision-digitalocean.yml`,
  `provision-instance-digitalocean.yml` and `provision-instance-tart.yml` from the release's
  `config/workflows`. Seedpod checks every workflow against its verbs at startup. The two instance files
  from before 2.3.0 are refused, because `instance.create` now requires `equivalents` and `size_prices`.
  `provision-digitalocean.yml` from before 2.3.0 still starts, but then no cluster records its size, and its
  `create` step keeps the old 60 s limit. In `provision-instance-digitalocean.yml`, the `create` step is now
  (`provision-instance-tart.yml` has the same `with` and `emit`, and keeps `timeout_seconds: 120`):

  ```yaml
    - id: create                        # firewall, then the droplet spi-{slug}
      uses: instance.create
      with: {provider: {from: spec.provider}, instance_id: {from: run.instance_id}, slug: {from: spec.slug},
             image: {from: spec.image}, vcpu: {from: spec.vcpu}, memory_mb: {from: spec.memory_mb},
             disk_gb: {from: spec.disk_gb},
             provider_size: {from: spec.provider_size}, region: {from: spec.region},
             equivalents: {from: spec.equivalents}, size_prices: {from: spec.size_prices}}
      timeout_seconds: 300              # DR-0061: was 120, for one POST. A refused size adds a GET /sizes (45 s) and a POST
                                        # (60 s) per equivalent. A timeout in the middle of a POST can leave a droplet with no
                                        # id recorded. A list of more than three sizes needs more.
      emit:                             # the ids, and (DR-0061) the size made and the template's price for it
        event: InstanceResourcesAllocated
        payload: {resource_ids: {from: create.resource_ids}, provider_size: {from: create.provider_size},
                  hourly_price: {from: create.hourly_price}}
  ```

  In `provision-digitalocean.yml`, these lines of the `create` step change. The other lines are as before:

  ```yaml
      timeout_seconds: 300              # DR-0061: 60 was one POST. A refused size now costs a GET /sizes (45 s) and one
                                         # POST (60 s) per equivalent, after the adopt, key and VPC reads. A step timeout
                                         # in the middle of a POST can leave a droplet that nothing records, so this is the
                                         # engine's default step limit. A list of more than three sizes needs more.
                                         # `provider` is DR-0022 ruling 1's late-binding key
      ...
      emit:                             #
        event: InfraAllocated           # persists resource_ids onto the cluster record via
        payload: {resource_ids: {from: create.resource_ids},   # Pillar 1, same tx as step success;
                  provider_size: {from: create.provider_size}} # DR-0061: and the droplet size used -> provider_config.size
  ```

  The `create` step of both DigitalOcean files now has 300 s. A refused size costs one more request for
  the size list (up to 45 s) and one `POST` (up to 60 s) for each equivalent. A list of more than three
  sizes needs a longer limit.
- **Provisions in progress survive the upgrade.** An instance or cluster that is being provisioned when
  seedpod restarts into 2.3.0 is resumed, or undone, as it was before. The step rows that 2.2.0 wrote have no
  `equivalents`, and seedpod reads them as empty. Such an instance is made without equivalents and
  keeps the price it was admitted at. If its droplet was already made, no size is recorded. The instance case is tested on tart and
  DigitalOcean, with no VM left over. Copy the workflow files first, as above.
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
