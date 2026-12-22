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

A clean exit does not say that the log is over. `kubectl` also exits with success when the API server closes the
stream while the container runs, and when a container restarts. So after a clean exit the provider reads the pod once.
It says that the log ended only if the container has terminated and will not start again, or if the pod is gone. If the
container runs or waits to start, or if the read fails, the log has not ended.

**The pod name.** It comes from a URL, and `kubectl` reads a name such as `-lapp=web` as an option. The provider
takes only a DNS subdomain, and passes it as `pod/<name>`. It does so for the pod details and for both log commands.

**2. A route, `GET /api/clusters/{id}/pods/{ns}/{pod}/logs/follow`.** It has the permission and the environment check of
the logs route. The body is `text/event-stream`. The UI reads it with `fetch` and the `Authorization` header, so no key
is in a URL. `EventSource` cannot do that. A failure before the first byte is an HTTP error. The frames are `lines`,
`skipped` (a count), `ended` (`log_ended`, `pod_gone` or `time_limit`) and `keepalive`. A body that ends with no
`ended` frame is a lost connection.

**3. Bounds.** A follow keeps at most 5,000 lines or 2 MiB of text for its reader. It drops the oldest and sends the
count. One batch holds at most 200 lines and 1 MiB. At most 20 follows run in the server, and 5 for one key. More get
429. A follow ends after one hour. Its place is free when `kubectl` is gone. Lines that no reader takes are dropped 15
seconds later.

**4. The end of the child.** Each follow has a task that reads `kubectl`, apart from the response. That task ends, and
the child with it, when the reader goes, when the key stops working, when the server gets a stop signal and after an
error. The key is checked before each frame (DR-0072), and every 15 seconds, also when the response cannot send. No
database transaction is open while the log streams (DR-0008).

**5. After a lost connection the UI asks for the last 1,000 lines, or more if more were asked for.** Each line starts
with the time that the node gave it. The UI takes it off before it shows the line. It finds the last lines that it
shows, by time and text, in the new tail. It adds only what follows them, and then it leaves nothing out. It does not
compare times, because a node's clock can go back. If the lines are not in the tail, it shows the whole tail and says
that lines may be missing.

The waits between attempts grow to 30 seconds. They are short again when a new line or a keepalive comes. After a 4xx
answer the UI does not try again by itself: it shows the reason and "Try again". A 400 on a log that was followed is
tried again five times, because a container that is just starting refuses the log for a moment. When the log ended,
the UI says why and has "Follow again".

**6. A tab that is hidden closes the follow after 5 seconds,** and opens it when it is seen again. A browser opens at
most 6 HTTP/1.1 connections to one host, and each tab holds the event stream and a follow.

## Options not taken

- **The hub and the event stream.** Each browser would get the logs of all followers, and the key would be in the URL.
- **`--since-time` after a lost connection.** It needs one more parameter, and a tail is enough for a short break.
- **A line number from the server.** A new connection is a new `kubectl`, which has no numbers.

## Consequences

- "Follow" is on by default on the Logs tab. `?follow=0` turns it off. A previous run is never followed. The word is
  not "Live", which in the nav means the event connection.
- Each follow costs one `kubectl` process and one connection to the cluster's API server.
- A container that restarts is followed again by itself.
- After a lost connection the whole tail can show a second time, with the note that lines may be missing. That is so
  when more lines were written than the tail holds.
- Several windows that are visible at once still use the browser's connections. Three windows with a followed log on
  one server use all six, and other requests then wait. HTTP/2 in front of the server removes the limit.
- A reader that reads nothing at all can hold a stop of the server for uvicorn's 30 seconds, as for the event stream.
  Its `kubectl` is gone at once.
