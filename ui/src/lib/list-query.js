/**
 * The query of a list, as both list pages have it (L8): `show` (the group), `q` (the filter), `sort` and `dir`.
 * `groups` names the groups; the first is the one with no `show` in the URL.
 */

export function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export const path = (...parts) => `/${parts.map(encodeURIComponent).join("/")}`;

/** `{show, q, sort, dir}` from a `URLSearchParams`. */
export function readList(query, groups) {
  const show = query.get("show");
  const sort = query.get("sort") || "";
  return {
    show: groups.includes(show) ? show : groups[0],
    q: query.get("q") || "",
    sort,
    dir: sort && query.get("dir") === "desc" ? "desc" : "asc",
  };
}

/** The address with the query of the list. What has its usual value is left out. `more` adds `[key, value]` pairs. */
export function withList(address, { show, q, sort, dir } = {}, groups, more = []) {
  const query = new URLSearchParams();
  const pairs = [["show", show !== groups[0] && show], ["q", q], ["sort", sort], ["dir", sort && dir === "desc" && dir], ...more];
  for (const [key, value] of pairs) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `${address}?${text}` : address;
}
