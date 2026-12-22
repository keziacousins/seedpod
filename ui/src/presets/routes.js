/**
 * Every URL of the Presets page (L8), read and written here and nowhere else.
 *
 *   /presets, /presets/:id
 *
 * The query of the list (`q`, `sort`, `dir`) stays in the URL while a panel is open. The forms have no URL.
 */
import { decode, path, readList, withList } from "../lib/list-query.js";

// The list has no groups.
const GROUPS = ["all"];

export const listUrl = (list) => withList("/presets", list, GROUPS);
export const presetUrl = (id, list) => withList(path("presets", id), list, GROUPS);

export const createLinks = (list) => ({
  list: () => listUrl(list),
  preset: (id) => presetUrl(id, list),
});

/** What a URL shows: `{list, preset}` with `preset` as `{id}` or null, `{redirect}`, or null for another page. */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  const [page, id, ...rest] = address.split("/").filter(Boolean).map(decode);
  if (page !== "presets") return null;
  const list = readList(new URLSearchParams(search), GROUPS);
  if (!id) return { list, preset: null };
  if (rest.length) return { redirect: presetUrl(id, list) };
  return { list, preset: { id } };
}
