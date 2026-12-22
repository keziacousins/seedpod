---
title: DR-0074 — a container log can be followed live
type: decision
status: proposal
created: 2026-12-22
updated: 2026-12-22
---

# DR-0074: a container log can be followed live

**Status: PROPOSAL.**

## Context

The Logs tab showed the log at the time of the read. To see new lines, a person pressed Refresh.

## Decision

**1. A new provider command, `KubeFollowPodLogs`.** It runs `kubectl logs -f --timestamps` on `transport.stream()`.
It first runs `kubectl logs --tail=0`. That call is bounded and prints nothing. So a pod or container that is not there,
an API server that cannot be reached and a refused key fail as they do for a read of the log, also when the container is
quiet. The provider does not connect again.

A `kubectl` that exits with a failure raises an error. After some output the error is always "unreachable": a lost
connection is not the end of a log. `stream()` now has a line limit, and it tells the exit code and the end of stderr.
A line over 16 KiB is cut and marked.

**2. A route, `GET /api/clusters/{id}/pods/{ns}/{pod}/logs/follow`.** It has the permission and the environment check of
the logs route. The body is `text/event-stream`. The UI reads it with `fetch` and the `Authorization` header, so no key
is in a URL. `EventSource` cannot do that. A failure before the first byte is an HTTP error. The frames are `lines`,
`skipped` (a count), `ended` (`log_ended` or `time_limit`) and `keepalive`. A body that ends with no `ended` frame is a
lost connection.

**3. Bounds.** A follow keeps at most 5,000 lines or 2 MiB of text for its reader. It drops the oldest and sends the
count. At most 20 follows run in the server, and 5 for one key. More get 429. A follow ends after one hour.

**4. The end of the child.** Each follow has a task that reads `kubectl`, apart from the response. That task ends, and
the child with it, when the reader goes, when the key stops working, when the server gets a stop signal and after an
error. The key is checked before each frame (DR-0072), and every 15 seconds, also when the response cannot send. No
database transaction is open while the log streams (DR-0008).

**5. After a lost connection the UI asks for the last 1,000 lines.** Each line starts with the time that the node gave
it, to the nanosecond. The UI takes it off before it shows the line. A line older than the newest line shown is left
out. At exactly that time, a line is left out as often as it is shown already. So two equal lines stay two. If the new
tail starts after the newest line shown, the UI says that lines may be missing there.

The waits between attempts grow to 30 seconds. After a 4xx answer the UI does not try again by itself: it shows the
reason and "Try again". A tab that is hidden for a minute closes the follow, and opens it when it is seen again.

## Options not taken

- **The hub and the event stream.** Each browser would get the logs of all followers, and the key would be in the URL.
- **`--since-time` after a lost connection.** It needs one more parameter, and a tail is enough for a short break.
- **A line number from the server.** A new connection is a new `kubectl`, which has no numbers.

## Consequences

- Live is on by default on the Logs tab. "Previous run" is never live.
- Each follow costs one `kubectl` process and one connection to the cluster's API server.
- `kubectl` exits with success when the API server closes the stream cleanly. The UI then says that the log ended.
- After a lost connection, a line that was written late with an earlier time than the newest one shown is left out.
- A reader that reads nothing at all can hold a stop of the server for uvicorn's 30 seconds, as for the event stream.
  Its `kubectl` is gone at once.
