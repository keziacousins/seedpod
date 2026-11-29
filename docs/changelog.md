---
title: Changelog — what each seedpod release changes, and the config changes it needs
type: reference
status: active
created: 2026-11-29
updated: 2026-11-29
---

# Changelog

Releases follow semver (DR-0060). The public surface is the HTTP API, seedpodctl, and the config
repository's format. Each entry has a **Config changes** section: start an upgrade there.

## 2.1.0 — unreleased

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
