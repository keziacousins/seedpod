/**
 * Every URL of the Deployments page (L8), read and written here and nowhere else.
 *
 *   /deployments, /deployments/:id[/history]
 *
 * The query of the list (`show`, `q`, `sort`, `dir`) stays in the URL while a panel is open.
 */
import { decode, path, readList, withList } from "../lib/list-query.js";

export const TABS = ["overview", "history"];

/** The groups of the list, as `show` names them. The first is the one with no `show` in the URL. */
export const GROUPS = ["current", "failed", "all"];

export const listUrl = (list) => withList("/deployments", list, GROUPS);
export const deploymentUrl = (id, tab, list) =>
  withList(path("deployments", id, ...(tab && tab !== "overview" ? [tab] : [])), list, GROUPS);

/** The same two, for a list with this query. */
export const createLinks = (list) => ({
  list: () => listUrl(list),
  deployment: (id, tab) => deploymentUrl(id, tab, list),
});

/**
 * What a URL shows: `{list, deployment}` with `deployment` as `{id, tab}` or null, or `{redirect}` for an address that
 * is not right, or null for another page.
 */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, id, ...rest] = address.split("/").filter(Boolean).map(decode);
  if (page !== "deployments") return null;
  const list = readList(new URLSearchParams(search), GROUPS);
  if (!id) return { list, deployment: null };
  const [tab = "overview", extra] = rest;
  if (extra || !TABS.includes(tab) || rest[0] === "overview") return { redirect: deploymentUrl(id, "overview", list) };
  return { list, deployment: { id, tab } };
}
