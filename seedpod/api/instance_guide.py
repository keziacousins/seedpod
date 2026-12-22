"""The text of ``GET /api/instance-guide`` and ``seedpodctl instances guide``: how to use a seedpod
instance, for an agent of any project. It is served by seedpod, so it matches the running version,
and an agent that can call the API can read it without access to this repository. Keep it to facts
that are true for every deployment: names that differ per deployment come from the API itself
(``instances templates``, ``instances get``).
"""

from __future__ import annotations

__all__ = ["INSTANCE_GUIDE"]

INSTANCE_GUIDE = """\
# Seedpod instances: a short guide

A seedpod instance is a VM that seedpod makes for you from a template, and destroys when its lease
ends. You get SSH access as an ordinary user with sudo. Seedpod does not run anything on it for you.

## 1. Choose a template

    seedpodctl instances templates

Each template shows its environment, its sizes with their hourly prices, its lease and maximum life,
and the secret names it allows. A template that names an environment can only be used in that
environment. Your API key must be allowed in it.

## 2. Create the instance

    seedpodctl instances create --slug <name> --template <template> --size <size> \\
        --environment <environment> --ssh-key-file ~/.ssh/<key>.pub [--secret NAME ...]

- `--slug` is your name for the VM: lowercase letters, digits and hyphens. A slug is never reused.
- `--ssh-key-file` is the PUBLIC key to authorize. Keep its private half: it is the only way in.
- `--secret NAME` asks for a stored secret by name. You never send a value. The template must allow
  the name, and the secret must be stored in that environment, or the boot fails and the VM is
  destroyed.
- A 429 answer names the limit you hit (count, CPU, memory or hourly spend).

## 3. Wait until it is active

    seedpodctl instances get <name>

The status goes from `provisioning` to `active`, usually in one to three minutes. `failed` comes
with a `failure_reason`. When the status is `active`, the `login` block tells you how to get in.

## 4. Log in

    ssh -i ~/.ssh/<key> <login.user>@<login.address>

- The user is the template's login user (normally `agent`). It has passwordless sudo and is in the
  docker group.
- SSH to the public address may be open only from some networks. If you asked for
  `TAILSCALE_AUTHKEY`, the VM is also on the tailnet as `login.tailnet_host`, and you can use that
  name from another tailnet machine.

## 5. Use the secrets

Each secret you named is a file, readable only by the login user, in the directory `secrets_dir`
(normally `/run/seedpod/secrets`):

    /run/seedpod/secrets/GH_TOKEN

- Seedpod does not put secrets in the environment, in git config or in any tool's config. Load
  what you need in the shell that needs it:

      export GH_TOKEN="$(cat /run/seedpod/secrets/GH_TOKEN)"

- For GitHub, `gh` reads `GH_TOKEN`. Then `gh auth setup-git` lets git clone and push with it.
- For Claude Code, `export CLAUDE_CODE_OAUTH_TOKEN="$(cat /run/seedpod/secrets/CLAUDE_CODE_OAUTH_TOKEN)"`.
- The directory is in memory. A reboot deletes it, and seedpod does not send the secrets again
  (not on renew either). Do not reboot an instance that needs its secrets.
- `TAILSCALE_AUTHKEY` is never in this directory: it is used to join the tailnet, then deleted.
- Do not copy a secret to disk, into a repository, or into a log.

## 6. Keep it, then give it back

    seedpodctl instances renew <name>      # extends the lease by the lease length
    seedpodctl instances destroy <name>    # when you are done

- When the lease ends, seedpod destroys the VM. Renew while you work.
- The maximum life (`hard_expires_at`) is fixed. Renew never goes past it. Plan to finish, or to
  start a new instance, before then.
- Anything only on the VM is lost when it is destroyed. Push your work.

## What is on the image

Ubuntu, with git, gh, curl, jq, Node, uv (Python), Docker and Claude Code. The VM has open access to
the internet. Install anything else with sudo after you log in.
"""
