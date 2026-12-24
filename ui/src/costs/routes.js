/**
 * Every URL of the Costs page (L8): `/costs`, with `month` (YYYY-MM, else this month), `by` (the split), and `q`, `sort`
 * and `dir` for the list of the month's items.
 */
export const SPLITS = ["environment", "repository", "created_by"];

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function costsUrl({ month, by, q, sort, dir } = {}) {
  const query = new URLSearchParams();
  const pairs = [["month", month], ["by", by !== SPLITS[0] && by], ["q", q], ["sort", sort], ["dir", sort && dir === "desc" && dir]];
  for (const [key, value] of pairs) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `/costs?${text}` : "/costs";
}

/** `{view}` for a URL of the page, or null for another page. */
export function parseRoute(url) {
  const [address, search = ""] = url.split("#")[0].split("?");
  if (address.split("/").filter(Boolean)[0] !== "costs") return null;
  const query = new URLSearchParams(search);
  const month = query.get("month");
  const by = query.get("by");
  const sort = query.get("sort") || "";
  return {
    view: {
      month: MONTH.test(month) ? month : "",
      by: SPLITS.includes(by) ? by : SPLITS[0],
      q: query.get("q") || "",
      sort,
      dir: sort && query.get("dir") === "desc" ? "desc" : "asc",
    },
  };
}
