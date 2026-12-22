/**
 * Every URL of the Secrets page (L8), read and written here and nowhere else.
 *
 *   /secrets, /secrets/:environment/:key
 *
 * `key` is the name of the secret, never its value. `show` is the environment of the list; with none, the page chooses
 * one. `show`, `q`, `sort` and `dir` stay in the URL while a panel is open.
 */
import { decode, path, readList, withList } from "../lib/list-query.js";

// The environments come from the server, so none is known here and `show` is kept as it is.
const NONE = [""];

export const listUrl = (list) => withList("/secrets", list, NONE);
export const secretUrl = (environment, key, list) => withList(path("secrets", environment, key), list, NONE);

/** The same two, for a list with this query. */
export const createLinks = (list) => ({
  list: () => listUrl(list),
  secret: (environment, key) => secretUrl(environment, key, list),
});

/** `{list, secret}` with `secret` as `{environment, key}` or null, `{redirect}`, or null for another page. */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, environment, key, ...rest] = address.split("/").filter(Boolean).map(decode);
  if (page !== "secrets") return null;
  const query = new URLSearchParams(search);
  const list = { ...readList(query, NONE), show: query.get("show") || "" };
  if (!environment) return { list, secret: null };
  if (!key) return { redirect: listUrl({ ...list, show: environment }) };
  if (rest.length) return { redirect: listUrl(list) };
  return { list, secret: { environment, key } };
}
