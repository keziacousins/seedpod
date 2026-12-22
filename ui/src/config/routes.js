/**
 * Every URL of the Config page (L8), read and written here and nowhere else.
 *
 *   /config
 *   /config/rules/:name[/yaml]   /config/profiles/:name[/yaml]   /config/strategies/:name
 *
 * The query of the list (`show`, `q`, `sort`, `dir`) stays in the URL while a panel is open.
 */
import { decode, path, readList, withList } from "../lib/list-query.js";

export const GROUPS = ["all", "rules", "profiles", "strategies"];

/** The tabs after the name, by kind. The first is the one with no part in the URL. */
export const TABS = { rules: ["overview", "yaml"], profiles: ["overview", "yaml"], strategies: ["overview"] };

export const listUrl = (list) => withList("/config", list, GROUPS);

// A browser takes a part of one dot or two, encoded or not, for a step in the path. So they go encoded twice.
const DOTS = { ".": "%2E", "..": "%2E%2E" };
const undot = (name) => Object.keys(DOTS).find((dots) => DOTS[dots] === name) || name;

export function itemUrl(kind, name, tab, list) {
  const parts = ["config", kind, DOTS[name] || name, ...(tab && tab !== "overview" ? [tab] : [])];
  return withList(path(...parts), list, GROUPS);
}

export const createLinks = (list) => ({
  list: () => listUrl(list),
  item: (kind, name, tab) => itemUrl(kind, name, tab, list),
});

/** What a URL shows: `{list, item}` with `item` as `{kind, name, tab}` or null, `{redirect}`, or null for another page. */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, kind, raw, tab, ...rest] = address.split("/").filter(Boolean).map(decode);
  const name = raw && undot(raw);
  if (page !== "config") return null;
  const list = readList(new URLSearchParams(search), GROUPS);
  if (!kind) return { list, item: null };
  if (!Object.hasOwn(TABS, kind) || !name) return { redirect: listUrl(list) };
  const known = !tab || (tab !== "overview" && TABS[kind].includes(tab));
  if (!known || rest.length) return { redirect: itemUrl(kind, name, "", list) };
  return { list, item: { kind, name, tab: tab || "overview" } };
}
