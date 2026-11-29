---
title: DR-0060 — releases follow semver, are tagged, and say which config changes they need
type: decision
status: active
created: 2026-11-29
updated: 2026-11-29
---

# DR-0060: releases follow semver

**Status: ACTIVE — ratified by Kezia, 2026-11-29.** It amends DR-0041 decision 4 (the release id).

## Context

Every release so far is `2.0.0a0+{sha}`. The version in `pyproject.toml` never changed. This causes
four problems:

- **Releases look the same.** Only the hash tells two releases apart. Nothing says whether an
  upgrade is safe, or whether it needs a config change.
- **Two version strings.** `GET /api/health` reports `2.0.0`, from a constant in
  `api/routers/health.py`. It does not match `pyproject.toml`.
- **Tools cache by version.** `uv tool install --force` reused a cached seedpodctl build, because
  the version string did not change.
- **Config changes are found late.** DR-0059 changed the inputs of `instance.boot`. The config
  repository's copies of two workflows had to change in the same release. Seedpod only parses
  workflows at startup, so a stale copy would have failed at the first boot, not at startup.

## Decision

**1. One version, in `pyproject.toml`.** The health endpoint reads the installed package's version.
`seedpod --version` and `seedpodctl --version` print it. No other copy exists.

**2. The public surface is the HTTP API, seedpodctl, and the config repository's format.** The
config format is the files under `config/`: templates, limits, profiles, rules, workflows,
providers and `environments.yml`.

- **Major:** something that works today stops working without a change on the caller's side. For
  example, an endpoint or a CLI flag is removed, a config field becomes required, or a workflow
  must be copied again because a verb's inputs changed.
- **Minor:** a new feature, or a config change that is optional.
- **Patch:** a fix that changes no surface.
- A database migration that runs by itself at startup does not, by itself, make a major version.

**3. A release is a tag.** A release is built from a commit on `main` with the tag `v{version}`,
where `{version}` is the one in `pyproject.toml`. `scripts/build_release.py` refuses to build a
release when HEAD does not have that tag.

- The release id is the version: `2.1.0`, not `2.1.0+{sha}`. The manifest still records the sha.
- `--untagged` builds a development release, with the id `{version}+{sha}`, as today. It is for
  tests and trials, never for minimax.
- To make a release: change the version and add the changelog entry in a PR. After the merge,
  tag the merge commit, push the tag, then build.

**4. A changelog.** `docs/changelog.md` has one entry for each release. Each entry has a section
**Config changes**, even when it is empty ("none"). It lists every edit that the config repository
needs for the release, so that an upgrade on minimax starts from that section.

**5. Seedpod checks its workflows at startup.** The composition root validates every workflow
definition against the real verb registry, with the same check the tests use. A workflow that does
not match its verbs stops startup, with the file and the reason. Before, only parsing ran at startup.

**6. The first version.** The release that runs on minimax now (`2.0.0a0+46c49b95`) is counted as
`2.0.0`. It has no tag. The first tagged release is `2.1.0`, and it holds this decision.

## Consequences

- An upgrade that needs config changes says so in the changelog, before anyone restarts.
- A stale workflow in the config repository fails at startup, while the old release can still be
  started again. It no longer fails at the first instance boot.
- Release directories on minimax get shorter names: `~/seedpod/releases/2.1.0`.
- A release needs one more step: the tag. It is a push to the public repository.
- Two builds of the same version cannot both be releases. A fix after a release is a new patch
  version.
