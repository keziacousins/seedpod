/**
 * The URL of the Activity page (L8): `/activity`, with the query of the list (`show`, `q`, `sort`, `dir`).
 */
import { readList, withList } from "../lib/list-query.js";
import { GROUPS } from "./model.js";

const IDS = GROUPS.map(({ id }) => id);

export const listUrl = (list) => withList("/activity", list, IDS);

/** `{list}` for a URL of the Activity page, or null for another page. */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, ...rest] = address.split("/").filter(Boolean);
  if (page !== "activity") return null;
  const list = readList(new URLSearchParams(search), IDS);
  return rest.length ? { redirect: listUrl(list) } : { list };
}
