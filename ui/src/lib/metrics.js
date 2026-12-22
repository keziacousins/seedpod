/**
 * Pure helpers for the metrics views (DR-0063): formatting, the "no data" rule, the colour of a figure,
 * the URL of `GET /api/metrics`, and the line of an hour's series as an SVG path.
 *
 * No DOM, no fetch. Two rules run through all of it:
 *
 *   1. "No data" is never a number. `null`, `undefined`, NaN and anything that is not a finite number is
 *      "no data", and is shown as that text. Zero is a real answer ("0 %") and is shown as one.
 *   2. A line has gaps. A point with no value breaks the line, and so do two points that are further apart
 *      than the collector's rhythm allows, so a stretch with no reading is never drawn as a straight run.
 */

export const NO_DATA = "no data";
export const NO_SWAP = "no swap";
export const DEFAULT_INTERVAL_SECONDS = 15;
export const GAP_FACTOR = 2.5; // a gap is more than this many intervals between two points

/** A finite number, or null. */
export function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** `45` -> "45%", `4.56` -> "4.6%", `null` -> "no data". Clamped to 0 to 100. */
export function formatPercent(value) {
  const n = num(value);
  if (n === null) return NO_DATA;
  const clamped = Math.min(100, Math.max(0, n));
  return `${clamped >= 10 ? Math.round(clamped) : clamped.toFixed(1)}%`;
}

const UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];

/** `1536` -> "1.5 KiB", `null` or a negative number -> "no data". */
export function formatBytes(value) {
  const n = num(value);
  if (n === null || n < 0) return NO_DATA;
  let size = n;
  let unit = 0;
  while (size >= 1024 && unit < UNITS.length - 1) {
    size /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(size)} B`;
  return `${size >= 100 ? Math.round(size) : size.toFixed(1)} ${UNITS[unit]}`;
}

/** Used over total: "1.0 GiB of 2.0 GiB". No data if either is missing. */
export function formatUsedOfTotal(used, total) {
  if (num(used) === null || num(total) === null) return NO_DATA;
  return `${formatBytes(used)} of ${formatBytes(total)}`;
}

/** 1000 millicores are one core. `250` -> "250m", `2.5` -> "2.5m", `1500` -> "1.50 cores". */
export function formatMillicores(value) {
  const n = num(value);
  if (n === null || n < 0) return NO_DATA;
  if (n >= 1000) return `${(n / 1000).toFixed(2)} cores`;
  if (n > 0 && n < 10) return `${n.toFixed(1)}m`;
  return `${Math.round(n)}m`;
}

/** The load average, two decimals. */
export function formatLoad(value) {
  const n = num(value);
  return n === null || n < 0 ? NO_DATA : n.toFixed(2);
}

/** Swap for a machine. A machine with no swap is "no swap", which is an answer; null is "no data". */
export function swapText(current) {
  if (!current) return NO_DATA;
  if (current.swap_total_bytes === 0) return NO_SWAP;
  return formatPercent(current.swap_percent);
}

/** Whether a `current` object holds any figure at all. */
export function hasFigures(current) {
  if (!current || typeof current !== "object") return false;
  return Object.values(current).some((v) => num(v) !== null);
}

/**
 * The tone of a percentage: "none" (no data), "ok", "warn" or "high". The default limits are 75 and 90.
 * Only a colour: nothing acts on it.
 */
export function toneFor(value, { warn = 75, high = 90 } = {}) {
  const n = num(value);
  if (n === null) return "none";
  if (n >= high) return "high";
  if (n >= warn) return "warn";
  return "ok";
}

/** Memory pressure is a share of time spent waiting, so its limits are lower than a fill level's. */
export const PRESSURE_LIMITS = { warn: 10, high: 25 };

/** True when the last good answer is older than two and a half polls: the page is showing old figures. */
export function isStale(lastOkMs, nowMs, intervalSeconds = DEFAULT_INTERVAL_SECONDS) {
  if (num(lastOkMs) === null) return false;
  return nowMs - lastOkMs > GAP_FACTOR * intervalSeconds * 1000;
}

/** The polling rhythm the server asked for, or 15 seconds. */
export function pollSeconds(response) {
  const n = num(response && response.interval_seconds);
  return n !== null && n > 0 ? n : DEFAULT_INTERVAL_SECONDS;
}

/** The URL of `GET /api/metrics`. Values are escaped. At most one of `instance` and `cluster`. */
export function metricsUrl({ instance, cluster, namespace, pod } = {}) {
  const params = [];
  const add = (key, value) => {
    if (value !== undefined && value !== null && value !== "") {
      params.push(`${key}=${encodeURIComponent(value)}`);
    }
  };
  if (instance) {
    add("instance", instance);
  } else if (cluster) {
    add("cluster", cluster);
    add("namespace", namespace);
    if (namespace) add("pod", pod);
  }
  return params.length ? `/api/metrics?${params.join("&")}` : "/api/metrics";
}

/** The server's `now` (an ISO string) in seconds since the epoch; the browser's clock if it is not one. */
export function nowSeconds(response, fallbackMs = Date.now()) {
  const ms = Date.parse(response && response.now);
  return Number.isFinite(ms) ? ms / 1000 : fallbackMs / 1000;
}

/** The largest finite value of a column, or null. */
export function maxOf(values) {
  let max = null;
  for (const v of values || []) {
    const n = num(v);
    if (n !== null && (max === null || n > max)) max = n;
  }
  return max;
}

const round = (x) => Math.round(x * 100) / 100;

/**
 * The line of one column of a series, as SVG path data in a `width` by `height` box.
 *
 * `series` is `{ t: [seconds...], <field>: [value or null...] }`. The x axis is the window of
 * `windowSeconds` that ends at `now` (seconds). The y axis runs from `min` to `max`; `max: "auto"` uses the
 * largest value in the column (or 1 if there is none above 0). A value outside the axis is clamped to it.
 *
 * The line breaks (a new `M`) at a point with no value, at a point whose time goes backwards, and where two
 * points are further apart than `gapFactor` times `intervalSeconds`. A segment of one point is a dot
 * (`h0`, drawn by a round line cap). Points outside the window, and points whose time is not a number, are
 * left out.
 *
 * Returns `{ d, segments, points }`: the path (empty when there is nothing to draw), how many pieces it has,
 * and how many points it draws.
 */
export function buildLinePath(
  series,
  field,
  { now, windowSeconds = 3600, intervalSeconds = DEFAULT_INTERVAL_SECONDS, width = 120, height = 28, min = 0, max = 100, gapFactor = GAP_FACTOR } = {},
) {
  const empty = { d: "", segments: 0, points: 0 };
  const times = series && Array.isArray(series.t) ? series.t : null;
  const values = series && Array.isArray(series[field]) ? series[field] : null;
  if (!times || !values || num(now) === null || !(windowSeconds > 0) || !(width > 0) || !(height > 0)) return empty;

  const top = max === "auto" ? Math.max(maxOf(values) ?? 0, 0) || 1 : max;
  const span = top - min;
  if (!(span > 0)) return empty;
  const start = now - windowSeconds;
  const limit = gapFactor * intervalSeconds;

  const pieces = [];
  let current = null;
  let lastT = null;
  let drawn = 0;
  const count = Math.min(times.length, values.length);
  for (let i = 0; i < count; i += 1) {
    const t = num(times[i]);
    if (t === null) continue;
    const v = num(values[i]);
    if (v === null) {
      current = null; // no data: the line stops here
      lastT = t;
      continue;
    }
    if (t < start || t > now + limit) continue;
    if (current !== null && (lastT === null || t < lastT || t - lastT > limit)) current = null;
    const x = round(Math.min(width, Math.max(0, ((t - start) / windowSeconds) * width)));
    const y = round(height - (Math.min(top, Math.max(min, v)) - min) / span * height);
    if (current === null) {
      current = [];
      pieces.push(current);
    }
    current.push([x, y]);
    lastT = t;
    drawn += 1;
  }
  const d = pieces
    .map((piece) =>
      piece.length === 1
        ? `M${piece[0][0]} ${piece[0][1]}h0`
        : `M${piece.map(([x, y]) => `${x} ${y}`).join("L")}`,
    )
    .join("");
  return { d, segments: pieces.length, points: drawn };
}

/** How many values of a column are real numbers. */
export function countValues(series, field) {
  const values = series && Array.isArray(series[field]) ? series[field] : [];
  return values.reduce((n, v) => (num(v) !== null ? n + 1 : n), 0);
}

/**
 * The overview's rows: every instance and cluster in one list, instances first, each in the order the API gives. Each
 * row keeps its own fields and gains `kind`, a display `name`, the `href` of its page, and a `key` that is unique across
 * both kinds.
 */
export function overviewRows(response) {
  if (!response) return [];
  const rows = [];
  for (const i of response.instances || []) {
    rows.push({ ...i, kind: "Instance", name: i.slug, href: `/instances/${encodeURIComponent(i.id)}`, key: `instance:${i.id}` });
  }
  for (const c of response.clusters || []) {
    rows.push({ ...c, kind: "Cluster", href: `/clusters/${encodeURIComponent(c.id)}`, key: `cluster:${c.id}` });
  }
  return rows;
}
