---
title: DR-0059 — boot secrets stay off disk, the tailnet key is consumed at boot, and project environments come from config
type: decision
status: active
created: 2026-11-29
updated: 2026-11-29
---

# DR-0059: boot secrets stay off disk, and the tailnet key is consumed

**Status: ACTIVE — ratified by Kezia, 2026-11-29.** It amends DR-0057 decisions 4, 6 and 9, and DR-0055 decision 8. It closes
DR-0057's open item "moving the environment list to config".

## Context

DR-0057 build step 2 delivers boot secrets by name. Three details in DR-0057 do not fit together, or
do not fit the public repository:

- **The payload file is on disk.** DR-0055 decision 8 writes the payload to
  `/etc/seedpod-boot/payload.json`. DR-0057 decision 4 says a secret is never written to disk. If
  the secrets travel in the payload, the file must move.
- **The tailnet key is readable by `agent`.** Decision 4 writes every delivered secret to
  `/run/seedpod/secrets/{NAME}`, owner `agent`. The Tailscale key is reusable. The entrypoint needs
  it once, to join. After that, any code that runs as `agent` could read it and send it out.
- **Real project names would go into public code.** Decision 9 adds the project environments to
  `CryptoService._ENVIRONMENT_KEY_MAPPING`. The environment names are the real project names, and
  this repository is public.

## Decision

**1. The payload travels on stdin and lands on tmpfs.** The boot step writes the payload to
`/run/seedpod-boot/payload.json`: mode `0600`, owner root, on `tmpfs`. It runs the entrypoint with
that path, then removes the file. It removes the file when the entrypoint fails too. This replaces
`/etc/seedpod-boot/payload.json` (DR-0055 decision 8). The entrypoint still gets the path as its one
argument, so an entrypoint that reads its argument needs no change.

**2. The payload shape.** One JSON object:

```json
{"ssh_public_key": "ssh-ed25519 ...", "slug": "do-test-1", "secrets": {"GH_TOKEN": "..."}}
```

`secrets` is always present. It is `{}` when the request names no secrets. `slug` lets the
entrypoint set the hostname `spi-{slug}`, the same name as the VM on both providers. This replaces
DR-0057 decision 4 item 2, which said the hostname is the slug.

**3. The entrypoint consumes `TAILSCALE_AUTHKEY`.** It uses the key to join the tailnet, with
hostname `spi-{slug}`. It does not write the key to `/run/seedpod/secrets`. Every other secret is
written there, as DR-0057 decision 4 says. If the join fails, the entrypoint fails, the boot step
fails, and the instance becomes `failed` (DR-0057 decision 6: no instance with part of its
secrets).

**4. A template with secrets names its environment.** `environment` stays optional on a template
with no `secrets`, so the templates that exist today still load. A template that lists `secrets`
must name an `environment`. A request for that template in another environment is 422. This
narrows DR-0057 decision 9, which made `environment` required on every template.

**5. Project environments come from config.** `config/environments.yml` lists the extra environment
names:

```yaml
projects: [exampleco, mapco]
```

- Each name uses the `DEV` key class. A project environment never uses the `PROD` key.
- The five built-in names (`local`, `development`, `ephemeral`, `staging`, `production`) stay in
  code. A config name that is the same as a built-in name, or is `all`, stops startup.
- An absent file means no extra environments.
- This replaces DR-0057 decision 9's "the two names are added there". A new project needs a config
  change, not a code change.

## Consequences

- An entrypoint built for DR-0055 that reads `/etc/seedpod-boot/payload.json` by its fixed path, and
  not from its argument, stops working. The base image's `seedpod-boot` reads its argument.
- The payload is in memory on the VM only for the time the entrypoint runs, and on tmpfs. A crash of
  the VM during the boot step loses it. That is correct: the step is not retried (DR-0055).
- A secret value is in memory in the seedpod process from the secret read to the end of one SSH
  write. The boot step does not log the payload, and the provider sends it on stdin only.
- Each secret read writes a `reveal` audit row with the actor `instance:{id}`.
- A tailnet join adds time to the boot step. The step's timeout (300 seconds) is enough.
- `config/environments.yml` is read at startup, by the app and by `seedpod` bootstrap commands, so
  a secret can be stored in a project environment before any instance exists.

## Not decided here

- How an agent host reaches an instance on the tailnet. That is the tailnet policy (DR-0057
  decision 7), not seedpod.
- Removing an instance from the tailnet at destroy. The key is ephemeral, so Tailscale removes the
  node when it goes offline.
