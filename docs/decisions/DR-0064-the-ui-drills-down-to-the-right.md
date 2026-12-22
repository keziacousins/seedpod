---
title: DR-0064 — the UI drills down to the right, and its rules are written down
type: decision
status: active
created: 2026-12-22
updated: 2026-12-22
---

# DR-0064: the UI drills down to the right

**Status: ACTIVE — accepted by Kezia, 2026-12-22.**

## Context

The UI came from v1, page by page. Each page stacks its sections from top to bottom. With sample data at 1440 × 900,
the cluster page is 1,620 px high and the instance page 1,222 px. Logs and environment variables scroll inside pages
that also scroll. Opening an item loses the list it came from. To compare the load of a cluster with that of an
instance, you leave both lists for a third page.

The look is spread over the pages as inline styles, so two pages that should match do not. Most UI work is done by
agents that start with no memory of the last page. A picture shows them what to copy, but not which part matters.

## Decision

1. **Lists open to the right.** An item opens in a panel that leaves the first column of its list visible. Something
   inside it opens in a second panel. The page itself never scrolls, and long content has a tab of its own.
2. **One Fleet list** replaces the Clusters, Instances and Metrics pages. This changes where decision 8 of DR-0063 is
   shown, not what it shows. The collector, `GET /api/metrics` and its permissions stay as they are.
3. **The rules are in [ui.md](../design/ui.md)**, which is normative. The reference screens in `ui-reference/` are
   examples of the rules. The rules win.
4. **Checks.** A rule that a test can hold gets a test. The rest are checked by a person or an agent, who compares
   the new screen with its reference in the PR. There is no pixel comparison with the reference.
5. **Two fields change.** Extending a cluster offers 1, 2, 8, 24, 72 or 168 hours, where it took any whole number from
   1 to 168. A lease is entered in hours, not seconds. The API does not change.

## Consequences

- A new screen has a place to start, and a reviewer has something to measure it against.
- The shared components come first. Fleet is the first page, and the test of whether the rules work.
- Until every page is rebuilt, old and new pages exist side by side.
- The workflow run and step screens need an API change first (`ui.md`, last section).
- The reference pictures add about 3 MB to the repository. They change only when a design changes.

## Not decided here

- The order in which the other pages are rebuilt.
- Screens designed for a phone.
