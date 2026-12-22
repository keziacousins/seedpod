---
title: DR-0066 — one usable admin key always stays, and a revoked key ends its event stream
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
---

# DR-0066: one usable admin key always stays, and a revoked key ends its event stream

**Status: ACTIVE.** Amends DR-0021 (`create-admin` mints only the first key) and adds to DR-0010 and DR-0044.

## Context

The only admin key could revoke itself. After that nobody could manage keys, and `seedpod-bootstrap create-admin`
refused to help: it stopped at any stored key with `*`, also a revoked or expired one, or one for a single environment.
Only a change to the database was left. An only admin key that expired had the same result.

An event stream checked its key once, when it opened. DR-0044 says that revocation is immediate, but a stream that was
open went on for as long as the client held it.

## Decision

A **usable admin key** is active, not expired, holds `*`, and is for all environments. This is what every `/api/keys`
route asks for (DR-0054).

**1. The API refuses to end the last usable admin key.** `DELETE /api/keys/{id}` and a `PATCH` with an `expires_at` that
has passed give 409, and nothing is changed. The check and the change are one transaction, so two admin keys cannot
revoke each other at the same time.

**2. `create-admin` refuses only while a usable admin key exists.** It needs the database file, as before. Whoever has
that file can already change the keys, so this gives nobody a new power.

**3. The event stream reads its key again before each frame.** If the key no longer works, the stream ends and the frame
is not sent. An idle stream ends at its next keepalive, at most 30 seconds later. `server_shutdown` is sent without
the check.

## Options not taken

- **Let `create-admin` always make a key.** Simpler, but a second run by mistake would leave an extra admin key.
- **Close the streams of a key when it is revoked.** It does not cover a key that expires, or a change made by
  `create-admin` or in the database.

## Consequences

- An only admin key can still expire. The way back is `create-admin`.
- To replace the only admin key, create the new one first.
- Each frame costs one read of `api_keys` for each open stream. It is a read by primary key, and it does not count as a
  use of the key.

## What pins it

- `tests/api/test_key_faults.py` — the last admin key, and the stream of a revoked and of an expired key.
- `tests/cli/test_bootstrap.py::test_create_admin_works_when_no_admin_key_is_usable`.
- `tests/api/test_events_sse.py::test_event_stream_yields_keepalive_data_frame_when_idle` — the idle stream.
