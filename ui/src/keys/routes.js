/**
 * Every URL of the API keys page (L8), read and written here and nowhere else.
 *
 *   /keys, /keys/:id, /keys/create (the form, over the list)
 *
 * `:id` is the number of the key, never the key. `show`, `q`, `sort` and `dir` stay in the URL.
 */
import { decode, path, readList, withList } from "../lib/list-query.js";

/** The groups of the list, as `show` names them. The first is the one with no `show` in the URL. */
export const GROUPS = ["current", "revoked", "all"];

export const listUrl = (list) => withList("/keys", list, GROUPS);
export const keyUrl = (id, list) => withList(path("keys", id), list, GROUPS);
export const createUrl = (list) => withList("/keys/create", list, GROUPS);

/** The same, for a list with this query. */
export const createLinks = (list) => ({
  list: () => listUrl(list),
  key: (id) => keyUrl(id, list),
  create: () => createUrl(list),
});

/** `{list, key, creating}` with `key` as `{id}` or null, `{redirect}`, or null for another page. */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, id, ...rest] = address.split("/").filter(Boolean).map(decode);
  if (page !== "keys") return null;
  const list = readList(new URLSearchParams(search), GROUPS);
  if (!id) return { list, key: null, creating: false };
  if (!rest.length && id === "create") return { list, key: null, creating: true };
  if (rest.length || !/^\d+$/.test(id)) return { redirect: listUrl(list) };
  return { list, key: { id }, creating: false };
}
