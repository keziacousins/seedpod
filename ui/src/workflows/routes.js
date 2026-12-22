/**
 * Every URL of the Workflows page (L8), read and written here and nowhere else.
 *
 *   /workflows, /workflows/timers, /workflows/:run[/steps[/:path[/input|output]]]
 *
 * A run's ID is a UUID, so "timers" is never one. The query (`show`, `q`, `sort`, `dir`) is that of the list behind
 * the panels.
 */
import { decode, path, readList, withList } from "../lib/list-query.js";

export const RUN_TABS = ["overview", "steps"];
export const STEP_TABS = ["overview", "input", "output"];
export const GROUPS = ["all", "running", "attention", "failed"];

const tabPart = (tab) => (tab && tab !== "overview" ? [tab] : []);

export const listUrl = (list) => withList("/workflows", list, GROUPS);
export const timersUrl = (list) => withList("/workflows/timers", list, GROUPS);
export const runUrl = (id, tab, list) => withList(path("workflows", id, ...tabPart(tab)), list, GROUPS);
export const stepUrl = (id, step, tab, list) => withList(path("workflows", id, "steps", step, ...tabPart(tab)), list, GROUPS);

export const createLinks = (list) => ({
  list: () => listUrl(list),
  run: (id, tab) => runUrl(id, tab, list),
  step: (id, step, tab) => stepUrl(id, step, tab, list),
});

/**
 * What a URL shows: `{list, timers, run, step}`, or `{redirect}`, or null for another page. `run` is `{id, tab}` and
 * `step` is `{path, tab}`, both or null. While a step is open, the tab of the run is "steps".
 */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, id, ...rest] = address.split("/").filter(Boolean).map(decode);
  if (page !== "workflows") return null;
  const list = readList(new URLSearchParams(search), GROUPS);
  const links = createLinks(list);
  const shown = (part) => ({ list, timers: false, run: null, step: null, ...part });

  if (!id) return shown();
  if (id === "timers") return rest.length ? { redirect: timersUrl(list) } : shown({ timers: true });

  const [tab = "overview", step, stepTab = "overview", extra] = rest;
  if (!RUN_TABS.includes(tab) || rest[0] === "overview") return { redirect: links.run(id) };
  if (!step) return shown({ run: { id, tab } });
  if (tab !== "steps") return { redirect: links.run(id) };
  if (extra || !STEP_TABS.includes(stepTab) || rest[2] === "overview") return { redirect: links.step(id, step) };
  return shown({ run: { id, tab }, step: { path: step, tab: stepTab } });
}
