---
title: DR-0072 — an event stream carries only what its key may see, and ends when it cannot go on
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
---

# DR-0072: an event stream carries only what its key may see, and ends when it cannot go on

**Status: ACTIVE.** Amends DR-0010 (points 2 and 3, and the alternative "strict scoping") and DR-0054 ("SSE progress
events" under "Not decided here").

## Context

DR-0010 kept v1's filter: an event with no environment went to every stream. The events of workflow runs had none, so
a key for one environment was also told about the runs of the others. DR-0054 then limited every REST route to the
environment of the key, and left the stream as it was.

Three more faults were in the same code:

- uvicorn waits for open connections before it runs the shutdown of the app, and the hub was closed in that shutdown.
  With one tab open, each stop took 30 seconds, and `server_shutdown` never reached a browser.
- `job_failed` is sent for a failed run and for a cancelled one, and did not say which.
- When a browser was 100 events behind, the hub skipped the next ones and said nothing. A page could stay wrong until
  the next event or a reload.

## Decision

**1. The events of a run have the environment of its cluster or its instance.** `OutboxRepository.insert_run_notify`
reads it, so no caller can leave it out.

**2. An event with no known environment goes only to keys for all environments.** The filter is now the rule of the REST
routes (`core/environment_scope.py`). DR-0010 did not want this because it would stop `server_shutdown`, job events and
`reconciliation_skipped` for a scoped key. Job events and `reconciliation_skipped` now have an environment, and
`server_shutdown` is sent past the filter: it is about no cluster.

**3. The hub closes when the stop signal arrives**, before uvicorn waits. A stream that opens after that gets
`server_shutdown` at once. The limit of 30 seconds stays, for a request that does not end.

**4. `job_completed` and `job_failed` have `status`**: `succeeded`, `failed` or `cancelled`. The topics stay as they
are.

**5. A stream that is too far behind ends.** The browser gets the 100 events that are queued, and then the end. It
connects again by itself, and the pages read their data again, as after any lost connection.

## Options not taken

- **A new topic `job_cancelled`.** Each page that listens for the end of a run would need it too.
- **Skip events and send a "you missed some" event.** It needs new code in each page. A lost connection already does
  the same.
- **A shorter limit for uvicorn.** It would also cut off requests that are doing work.

## Consequences

- A key for one environment no longer gets the workflow events of the others. A key for all environments gets what it
  got before.
- Workflow events that were written before the update and not yet sent have no environment. Only keys for all
  environments get them.
- Each workflow event costs one more read, by primary key.

## Not decided here

- **Events of an instance go to every stream of its environment**, not only to that of the key that owns it. This is so
  for `instance_state_changed` and for the runs of an instance. `GET /api/workflows` and `GET /api/timers` do the same
  (DR-0055, "Its timers and runs follow it"), but `/api/instances` shows a key only its own. A change belongs in all of
  them together.

## What pins it

- `tests/app/test_stop_with_open_streams.py` — a stop with an open stream, and a browser that does not read, on a real
  socket.
- `tests/runtime/test_sse_hub.py` — the filter, the end of a slow stream, and a stream opened while the hub closes.
- `tests/engine/test_engine_smoke.py` and `tests/engine/test_instance_lifecycle.py` — the environment and the `status`
  of the events of a run.
