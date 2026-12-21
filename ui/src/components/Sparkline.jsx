import { buildLinePath, countValues, DEFAULT_INTERVAL_SECONDS, NO_DATA, nowSeconds } from "../lib/metrics";

/**
 * Sparkline - the last hour of one column of a metrics series, as an inline SVG line (DR-0063).
 *
 * `series` is the `series` object of an entry from `GET /api/metrics`; `field` names one column of it;
 * `response` is the whole answer (for `now`, `window_seconds` and `interval_seconds`). A column with no
 * reading in the hour shows the words "no data", never a flat line at zero. Gaps break the line.
 *
 *   <Sparkline series={entry.series} field="cpu_percent" response={data} label="CPU" />
 *
 * `max="auto"` scales to the largest value, for figures with no natural limit (millicores, bytes).
 */
export function Sparkline({ series, field, response, label, max = 100, width = 120, height = 28, tone = "ok" }) {
  if (countValues(series, field) === 0) {
    return <span className="metric-nodata">{NO_DATA}</span>;
  }
  const { d } = buildLinePath(series, field, {
    now: nowSeconds(response),
    windowSeconds: (response && response.window_seconds) || 3600,
    intervalSeconds: (response && response.interval_seconds) || DEFAULT_INTERVAL_SECONDS,
    width,
    height,
    max,
  });
  const text = `${label || field}, last hour`;
  return (
    <svg
      className={`sparkline sparkline-${tone}`}
      role="img"
      aria-label={text}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      preserveAspectRatio="none"
    >
      <title>{text}</title>
      <line className="sparkline-base" x1="0" y1={height} x2={width} y2={height} />
      {d ? <path className="sparkline-line" d={d} fill="none" /> : null}
    </svg>
  );
}
