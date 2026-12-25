---
title: UI rules — layout, components, colour and wording
type: design
status: active
created: 2026-12-22
updated: 2026-12-25
---

# UI rules

Read this before you change anything in `ui/`. It says how a screen is put together. The
[reference screens](#reference-screens) show the result. If a screen and a rule disagree, the rule wins, and the
screen is a bug to report. [DR-0064](../decisions/DR-0064-the-ui-drills-down-to-the-right.md) says why the UI is
built this way. [ui-contract.md](ui-contract.md) says what the server sends.

Each rule ends with how it is checked: **auto** is for a test in CI, **eye** is for a comparison with the reference
screens. **New** marks a rule that no reference screen shows yet.

The shared components in `ui/src/kit/` follow these rules, and CI checks them on made-up screens. Every page follows
them too, and the browser tests in `ui/e2e/` check that.

## Layout

- **L1.** The page never scrolls. Each column has one scroll area, and no scroll area is inside another. *(auto)*
- **L2.** The left nav goes to a list. Clicking a row opens a panel on the right that covers the list, except its
  first column. *(eye)*
- **L3.** Something inside that item, such as a pod or a step, opens as a second panel. The first list then folds to a
  strip of state marks. There is no third panel: a container is a choice inside the pod. *(eye)*
- **L4.** Long content is always a tab of its own: logs, environment variables, events, YAML, full lists. *(eye)*
- **L5.** An overview holds facts, usage and short tables only. If a table can grow, show the rows that need attention
  and a button to the full list. *(eye)*
- **L6.** Clusters and instances are one list, **Fleet**. Usage is a set of columns in it. *(eye)*
- **L7.** Things that belong to the whole app sit at the bottom of the nav: the live state, theme, log out, collapse.
  The top bar holds only the breadcrumb. *(eye)*
- **L8. New.** Every list, panel and tab has its own URL. Back closes the last thing opened. *(auto)*
- **L9. New.** At 900 px and below, the nav shows icons only and a panel covers the whole list. A phone is not a
  target, but nothing may be out of reach there. *(eye)*
- **L10. New.** A row of the Costs list opens its panel in the Fleet, and closing that panel returns to Costs.
  *(auto)*

## Components

- **C1.** Pages use the shared table, panel, form and dialog. They add no CSS of their own and no inline styles,
  except a size that comes from data. *(auto)*
- **C2.** Every list is the same table. Every column sorts, and there is one text filter. Groups, such as "Needs
  attention", are buttons with counts. *(eye)*
- **C3.** The first column holds the state mark, the name, and a second line that says what the thing is. *(eye)*
- **C4.** A list's create button is at the right of its filter bar. An item's actions are in its panel header. *(eye)*
- **C5.** At most one filled button in the top layer. A destructive action is outlined in red there, and filled only
  in its confirm dialog. *(auto)*
- **C6.** Things in a row start on the same line: cells with their row's name, and a button with the first line of its
  value. The names stay in view when a list scrolls sideways. *(auto)*
- **C7.** Copy, show and hide are small icons beside the value. Each has its word as its label and tooltip. A copy that
  worked shows a tick, and one that did not says so in words. The screen that shows a secret once (F6) keeps the word
  "Copy". *(auto)*

## Forms and dialogs

- **F1.** A form with fields opens as a panel on the right, over a dimmed page. The fields scroll and the buttons do
  not. *(eye)*
- **F2.** A decision with no more than one choice opens as a small dialog. *(eye)*
- **F3.** A dialog's title names the thing. Its text says what happens, what is lost, and whether it can be undone.
  *(eye)*
- **F4.** An error shows under its field. The API's own error text shows above the buttons, unchanged. What the person
  typed stays. *(auto)*
- **F5.** An option that cannot be chosen stays in the list and says why. *(eye)*
- **F6.** A secret that is shown once gets a screen of its own, and says that it is shown once. *(eye)*
- **F7. New.** While a form is being sent, its button is disabled and says so: "Creating". *(auto)*
- **F8. New.** When a key stops working, the login shows and a half-filled form is lost, on purpose, because nothing of
  the old key may stay. Only a new key that is shown once holds the login back. *(auto)*

## State and colour

- **S1.** Colour means state. Nothing else is coloured, except links, the selected row and the one filled button.
  *(eye)*
- **S2.** State is a shape first and a colour second. The five marks are in the `Foundations` screen. *(eye)*
- **S3.** Something with no state, such as a preset or a secret, gets no mark. *(eye)*
- **S4.** A usage line is grey until the figure passes its limit. The limits are in `ui/src/lib/metrics.js`: 75 and 90
  percent, and 10 and 25 for memory pressure. For a pod or a container, the percentages are of its memory limit. Its CPU
  gets no colour, and neither does memory without a limit. *(auto)*
- **S5.** A figure that could not be read says "no data". It is never shown as 0, and never left out. *(auto)*
- **S6.** A failure shows at the top of the overview: what failed, the reason, and a button to the place that explains
  it. *(eye)*
- **S7.** Colours, sizes and fonts come from the design tokens. Text has a contrast of at least 4.5 to 1 in both
  themes. *(auto)*
- **S8.** In Fleet, "Needs attention" holds what is in a bad state, and what is close to running out of memory: memory,
  swap or memory pressure past its red limit. A busy CPU and an orange figure do not count. *(auto)*
- **S9. New.** The figure of a pod or a container stands with its request and limit. On a usage line, the request is
  dotted and the limit is dashed. "No limit" is said in words, and only when the server knows it. *(auto)*

## Loading, empty and offline

- **E1. New.** On a first load, the header, tabs and column names show at once. "Loading" shows in the empty area only
  after 300 ms. *(auto)*
- **E2. New.** A refresh keeps the old rows on screen. The selection, sort and scroll position do not move. *(auto)*
- **E3.** An empty list says so in one sentence. An empty filter result repeats the filter: Nothing matches "api".
  *(auto)*
- **E4. New.** If a load fails, the column shows the API's error and a **Try again** button. If there are old rows, they
  stay, and the message says how old they are. *(auto)*
- **E5. New.** When live updates stop, the Live item in the nav changes to the "needs attention" mark and says
  "Reconnecting". Nothing covers the page. When they return, the page reads its data again. A key without
  `events:stream` gets no live updates: the item says "No live updates", with a neutral mark, and nothing retries.
  *(auto)*
- **E6. New.** Pods and their events can change without Seedpod, so they are read again every 15 seconds while the page
  is visible. When a pod's panel finds that the pod is gone, the list beside it is read again at once. *(auto)*
- **E7. New.** When the server has a newer version of the UI than the page, the bottom of the nav shows **Load new
  version**. The page never loads itself again: that could lose what is typed. *(auto)*
- **E8. New.** When the app's script does not load, the page reads itself from the server again, once. If that does not
  help, it says "Seedpod did not load", with **Try again**, and tries again when the connection returns or the page is
  looked at. It is never blank. *(auto)*

## Keyboard

- **K1.** Everything that can be clicked is a real button, link or field, with a label. *(auto)*
- **K2. New.** Escape closes the top layer: dialog, then form, then the rightmost panel. A form with changes in it does
  not close on Escape. *(auto)*
- **K3. New.** Focus moves into what opens, stays inside a form or dialog, and returns to what opened it. In a dialog
  that destroys something, it starts on Cancel. *(auto)*

## Wording

- **W1.** A button says what it does: "Create instance", not "Submit". The same words are used in the message that
  follows. *(eye)*
- **W2.** Use sentence case, short sentences and plain words. Show durations in hours and minutes, not seconds. *(eye)*
- **W3.** Name the thing the person knows, such as the cluster's name. Show an ID only as a fact. *(eye)*

## Reference screens

`ui-reference/screens/` has one picture for each screen. `ui-reference/canvas/` has their source, with made-up data.
`Main` is a prototype you can click through:

```bash
uv run python docs/design/ui-reference/shoot.py --serve
```

| Group | Screens |
|---|---|
| Fleet | `Main`, `Cluster`, `PodList`, `Pod`, `Logs`, `Environment`, `Instance`, `FleetLight`, `PodLight` |
| Forms and dialogs | `CreateInstance`, `DeployPreset`, `DestroyCluster`, `ExtendTime`, `RestoreSnapshot`, `CreateKey`, `KeyCreated`, `Login` |
| Other details | `Deployment`, `Run`, `Step`, `Snapshot`, `Preset`, `Profile`, `ApiKey`, `Secret` |
| System | `Layout`, `Foundations`, `Components`, `DataTable`, `FormPanel`, `ConfirmDialog` |

- The design tokens are in `ui/src/kit/styles/tokens.css`. That file is the source. `canvas/seedpod.css` is a copy for the
  drawings.
- The source is a drawing, not code to copy. `support.js` is only a viewer.
- New designs are drawn on a private canvas first. When one is agreed, copy its files into `canvas/`, run
  `shoot.py`, and commit both with the rule that changed.

## How to build a screen

1. Find its reference screen. If there is none, use the nearest one and these rules, and say so in the PR.
2. Build it from the shared components. If one is missing, add it to the shared set, not to the page.
3. Run it with the same kind of data as the reference, at 1440 × 900, in both themes.
4. Put your screenshot next to the reference in the PR. Name every difference and the reason for it. Do not compare
   pixel by pixel: fonts and real data differ.
5. If a rule does not fit, stop and ask. Change the rule here, in the same PR. Do not break it silently.

## What the server does not send yet

The reference screens show this. It needs an API change before the screen can be built.

- **The pod that made a deployment fail** (`Deployment`). It is only in the text of the failure reason.

`GET /api/metrics` sends the last hour of a pod only when one pod is asked for. The pod list therefore shows current
figures without lines. That is on purpose.
