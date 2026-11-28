---
title: DR-0057 — instance images come from one recipe, templates fit a use case, and boot secrets go by name
type: decision
status: active
created: 2026-11-28
updated: 2026-11-28
---

# DR-0057: instance images, templates and secrets by name

**Status: ACTIVE — ratified by Kezia, 2026-11-28.** It amends DR-0055 decision 8 and closes two of
its open items: "boot secret delivery" and "building or refreshing template images".

## Context

DR-0055 gives an agent a bare VM from a template. DR-0056 puts it on DigitalOcean too. To be useful,
the VM needs three more things:

- **Tools.** An image with Claude Code (and later pi), git, a forge CLI, and the project's toolchain.
  Today a template names an image that someone made by hand. On tart that is `setup-dev-vm.sh` in
  `~/vm-infra` on minimax. On DigitalOcean there is no image yet.
- **A shape for each use case.** Two use cases come first:
  - **Long test VM.** An agent sets up a VM for a set of tests and keeps it for hours.
  - **PR build.** An agent checks out a branch, builds it, runs the checks, and leaves. Minutes to an
    hour or two.
- **Credentials.** An inference key, and a token for a forge. DR-0055 refuses boot secrets, because a
  run input is stored as plaintext in `effects_outbox` and `workflow_runs.args`.

Two projects will use this from the start, and they differ:

| | Finco | Cadastral (Ferantos) |
|---|---|---|
| Toolchain | JVM, Python, Node, Docker, Postgres client | Node and pnpm, git submodules |
| Code | GitHub, `Finco-Digital` | GitHub, `Ferantos` |
| Issues and coordination | GitHub | Forgejo and the cadastral hub, on the tailnet only |
| Agent identity | one per session | one Forgejo user per role, each with its own token |
| Why instances | test stacks that need a whole VM | `ferantos-dev` is short of memory, so heavy checks must run elsewhere |

So the design cannot assume one forge, one GitHub organization, or that a token can be minted.

## Decision

**1. One image recipe, two builders.** Images are built with Packer. One template has a `tart`
source (arm64, on minimax) and a `digitalocean` source (amd64, a snapshot). Both run the same
provisioning scripts. Building is an operator task run from a shell. Seedpod does not build images
and has no API for it (DR-0056 stays true).

**2. Two layers.**

- **Base layer**, in this repository under `images/base/`. It is shared by every project:
  - OS updates, keys-only SSH, `ufw`.
  - A user `agent`, with passwordless sudo and the `docker` group. Docker access is root access, so
    refusing sudo would protect nothing.
  - git, gh, curl, jq, uv, Node, Docker, Claude Code. pi when it ships.
  - Tailscale, installed but not logged in.
  - The real seedpod entrypoint (decision 4).
- **Project layer**, in the project's own repository at `.seedpod/image.sh`. It runs as the last
  provisioning step. It installs the toolchain, fetches dependencies into caches, and can keep a
  bare mirror of the repository so that a checkout is fast. It must not hold secrets.

`setup-dev-vm.sh` is the starting point for both layers: what is common moves to the base, and what is
Finco's moves to Finco's project layer.

**3. Images are named by project and date, and rebuilt on a schedule.** A name is
`{project}-{yyyymmdd}`, for example `cadastral-20261201`. Templates name an exact image. A new image
is a template change in the config repository, so a rollback is a revert. Keep the previous image
until its replacement has run a real workload.

- **tart:** images live on the internal disk of minimax, so a clone costs no space.
- **DigitalOcean:** a snapshot is billed per GB each month, and it must exist in each region a
  template uses. Delete snapshots older than the previous one.
- Rebuild each week, and when a project's toolchain changes.

**4. The entrypoint contract.** The template's entrypoint reads `/etc/seedpod-boot/payload.json` and:

1. Installs the requester's public key for `agent`.
2. Sets the hostname to the instance slug.
3. Writes each delivered secret to `/run/seedpod/secrets/{NAME}`: mode `0400`, owner `agent`, on
   `tmpfs`. A secret is never written to disk, never put in the environment of the boot step, and
   never logged.
4. If `TAILSCALE_AUTHKEY` was delivered, joins the tailnet with hostname `spi-{slug}`.

The base layer owns this script. A project layer does not change it.

**5. A template fits one use case.** A template is one provider, one image, one use case. Its name is
`{project}-{use}-{provider}`, for example `cadastral-pr-tart` or `finco-test-digitalocean`. The two use
cases differ only in template fields:

| Field | Long test VM | PR build |
|---|---|---|
| `lease_seconds` | 4 hours | 1 hour |
| `max_lifetime_seconds` | 12 hours | 3 hours |
| sizes | medium and large | small and medium |
| `secrets` (decision 6) | may include write tokens and a tailnet key | read-only tokens only |

Two projects, two use cases and two providers make eight templates. A template with an image for
each provider is a later change, not part of this decision.

**6. Boot secrets go by name.** This replaces DR-0055's refusal of boot secrets.

- A template lists the secret names it may receive: `secrets: [ANTHROPIC_API_KEY, GH_TOKEN, ...]`.
- A create request may name secrets: `"secrets": ["ANTHROPIC_API_KEY"]`. A name that is not on the
  template's list is 422. A value in the request is still 422.
- Only names are stored: in the instance row, the run inputs and the outbox.
- When the boot step runs, it reads each value from the secret store, in the instance's
  environment. It sends the values over the same pinned SSH connection as the payload, on stdin. A
  value never passes through a run input.
- A missing secret fails the boot step, and the instance becomes `failed`. Seedpod does not boot an
  instance with part of its secrets.
- Each read is a secret audit row, with the actor `instance:{id}`.
- Renew does not deliver secrets again. A secret that expires during the lease is the holder's
  problem (decision 7).

**7. Credentials for each purpose.**

- **Inference keys.** One key for each project and use case, with a spend limit at the provider.
  PR-build templates get a key with a low limit.
- **GitHub.** A fine-grained token for each project, with access to only that project's
  repositories. A PR-build template gets a read-only token (contents: read). A long test VM may get
  write access to contents and pull requests.
- **Forgejo.** A token for each role, as cadastral has today. Names follow the role:
  `FORGEJO_TOKEN_BACKEND`. Forgejo has no short-lived installation tokens, so these are static.
- **Tailnet.** An ephemeral, pre-authorized Tailscale auth key with the tag `tag:seedpod-instance`.
  The tailnet policy lets that tag reach only the services a project needs, for example Forgejo
  (3000) and the cadastral hub (4100) on `ferantos-dev`. Only long test VM templates list it.

Short-lived GitHub App installation tokens, minted per instance, are better than fine-grained tokens.
They need a minting step and a refresh on renew, and Forgejo has no equivalent. They are a later DR.
This decision keeps every credential a stored secret, so that one path serves both forges.

**8. A PR build is untrusted work.** It runs code from the branch, with open egress (DR-0055). So
anything on the VM can be read and sent out. A PR-build template must not list a write token, a
tailnet key, or an inference key without a low spend limit. This is a review rule for the config
repository, not code: a token's scope is set at the forge, and seedpod cannot see it.

**9. Each project is a seedpod environment.** Instances for a project use an environment with the
project's name: `finco`, `cadastral`. The project's secrets are stored in that environment. Each
project's agents use API keys scoped to it (DR-0054).

- A `cadastral` key can create, see and destroy only `cadastral` instances, and an instance in
  `cadastral` receives only `cadastral` secrets. DR-0054 already enforces this. No new check is needed.
- A template names its environment: `environment: cadastral`. A request for that template in another
  environment is 422. Without this, a `*` key could boot a cadastral image with Finco's secrets.
- The environment list is fixed in `CryptoService._ENVIRONMENT_KEY_MAPPING`. The two names are added
  there, with the `DEV` key class. A new project is a code change to that list until the list moves
  to config.
- `per_environment` limits now act as limits for each project.

## Consequences

- Getting a new project onto instances is one procedure: write `.seedpod/image.sh`, build the image
  on both providers, add four templates, add the project's environment, store the project's secrets in
  it, and give its agents keys scoped to it.
- An environment now means a project for instances, and a deployment stage (`staging`,
  `production`) for clusters. The two uses share one list.
- `CreateInstanceRequest` gains `secrets`. The instance row gains a `secrets` column (names only), and
  that needs a migration. `InstanceTemplate` gains `secrets`.
- The boot step needs read access to the secret store. It is a step, not a provider, so the rule that
  providers are stateless still holds.
- A value read at boot is in memory in the seedpod process for the length of one SSH write.
- `secret_requirements.py` and the secrets UI already list secrets for each environment. Instance
  secrets are listed there too.
- Images on DigitalOcean are a small monthly cost: about two snapshots for each project.
- A static token that leaks is valid until it is revoked. That is the cost of decision 7. Scope each
  token to one project, and rotate on a schedule.

## Not decided here

- **Moving the environment list to config**, so that a new project needs no code change (decision 9).
- **GitHub App tokens** (decision 7).
- **A tailnet key for DigitalOcean instances** needs the tailnet policy change first. Until then, a
  DigitalOcean instance cannot reach Forgejo or the cadastral hub.
- **Egress control** stays open, as in DR-0055.

## Build order

1. Base layer and the entrypoint, on both providers. Agents push their own secrets over SSH until
   step 2.
2. Secrets by name (decision 6), the `finco` and `cadastral` environments, and the template's
   `environment` field (decision 9).
3. The cadastral project layer and its four templates: the PR-build template first, because it takes
   heavy checks off `ferantos-dev`.
4. The Finco project layer, from `setup-dev-vm.sh`.
