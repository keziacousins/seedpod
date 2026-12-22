/**
 * Every URL of the Snapshots page (L8), read and written here and nowhere else.
 *
 *   /snapshots, /snapshots/:id
 *
 * The query of the list (`show`, `q`, `sort`, `dir`) stays in the URL while a panel is open.
 */
import { decode, path, readList, withList } from "../lib/list-query.js";

/** The groups of the list, as `show` names them. The first is the one with no `show` in the URL. */
export const GROUPS = ["all", "manual", "auto"];

export const listUrl = (list) => withList("/snapshots", list, GROUPS);
export const snapshotUrl = (id, list) => withList(path("snapshots", id), list, GROUPS);

/** The same two, for a list with this query. */
export const createLinks = (list) => ({
  list: () => listUrl(list),
  snapshot: (id) => snapshotUrl(id, list),
});

/**
 * What a URL shows: `{list, id}` with `id` of the open snapshot or null, or `{redirect}` for an address that is not
 * right, or null for another page.
 */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, id, ...rest] = address.split("/").filter(Boolean).map(decode);
  if (page !== "snapshots") return null;
  const list = readList(new URLSearchParams(search), GROUPS);
  if (rest.length) return { redirect: snapshotUrl(id, list) };
  return { list, id: id || null };
}
