import { NO_DATA, formatPercent, num } from "../lib/metrics.js";
import { formatDuration, parseUTC } from "../lib/time-utils.js";

const isBlank = (value) => value === undefined || value === null || value === "" || Number.isNaN(value);

/** A link cell is `{text, href}` or plain text. */
export const linkText = (value) => (value && typeof value === "object" ? value.text : value);

/** An address the API gave is only followed if it is a web address, or one of this site. */
export function isWebAddress(href) {
  try {
    return ["http:", "https:"].includes(new URL(href, window.location.href).protocol);
  } catch {
    return false;
  }
}

/** A usage figure as it is written (S5). */
export const usageText = (usage) => (num(usage?.value) === null ? NO_DATA : usage.text || formatPercent(usage.value));

/** The length of the longest figure in a usage column. "no data" has no line beside it, so it does not count. */
export const longestFigure = (rows, key) =>
  rows.reduce((longest, { [key]: usage }) => Math.max(longest, num(usage?.value) === null ? 0 : usageText(usage).length), 0);

/** What a cell shows, as strings. The filter looks in these. */
function shownText(column, row) {
  if (column.kind === "name") return [row.name, row.sub];
  const value = row[column.key];
  if (column.kind === "usage") return value?.pending ? [] : [usageText(value)];
  if (column.kind === "link") return [linkText(value)];
  if (column.kind === "tags") return value || [];
  return [value, row[`${column.key}Note`]?.text];
}

export function matches(row, columns, filter) {
  const needle = filter.trim().toLowerCase();
  if (!needle) return true;
  return columns.some((column) =>
    shownText(column, row).some((text) => !isBlank(text) && String(text).toLowerCase().includes(needle)),
  );
}

function sortValue(column, row) {
  if (column.sortValue) return column.sortValue(row);
  if (column.kind === "name") return row.name;
  const value = row[column.key];
  if (column.kind === "usage") return num(value?.value);
  if (column.kind === "link") return linkText(value);
  if (column.kind === "tags") return value?.join(" ");
  return value;
}

/** A missing value sorts last, whichever way the column runs. Numbers sort as numbers. */
export function sortRows(rows, column, dir) {
  if (!column) return rows;
  const sign = dir === "desc" ? -1 : 1;
  return rows
    .map((row) => [sortValue(column, row), row])
    .sort(([a], [b]) => {
      if (isBlank(a) || isBlank(b)) return isBlank(a) - isBlank(b);
      if (typeof a === "number" && typeof b === "number") return a === b ? 0 : (a < b ? -1 : 1) * sign;
      return String(a).localeCompare(String(b), undefined, { numeric: true }) * sign;
    })
    .map(([, row]) => row);
}

/** The next sort after a click on a column's header. A usage column starts with the largest. */
export function nextSort(sort, column) {
  if (sort?.key === column.key) return { key: column.key, dir: sort.dir === "asc" ? "desc" : "asc" };
  return { key: column.key, dir: column.kind === "usage" ? "desc" : "asc" };
}

/** How old `asOf` (ISO string, ms or Date) is, in days, hours and minutes (W2). */
export function age(asOf, now = Date.now()) {
  const then = typeof asOf === "string" ? parseUTC(asOf).getTime() : Number(asOf);
  const seconds = (now - then) / 1000;
  return seconds < 60 ? "less than a minute" : formatDuration(seconds - (seconds % 60));
}
