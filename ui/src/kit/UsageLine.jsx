import { buildLinePath, maxOf, nowSeconds, num, pollSeconds, toneFor } from "../lib/metrics.js";

const SIZES = { cell: [72, 22], gauge: [240, 48] };

/**
 * The tone of a usage figure: "none" until it reaches a limit, then "warn" or "fail" (S4). `limits` is
 * `{warn, high}`: leave it out for 75 and 90, and pass null for a figure that has no limit.
 */
export function usageTone(value, limits) {
  if (limits === null) return "none";
  return { warn: "warn", high: "fail" }[toneFor(value, limits)] || "none";
}

/** The last reading of a column, or null when the newest point has no value. */
function lastValue(series, field) {
  const values = series?.[field];
  return values?.length ? num(values[values.length - 1]) : null;
}

/** The shape under the line. Each piece of the line is closed on its own, so a gap stays a gap. */
function areaPath(d, bottom) {
  return d
    .split("M")
    .filter((piece) => piece.includes("L"))
    .map((piece) => {
      const points = piece.split("L");
      const [first] = points[0].split(" ");
      const [last] = points[points.length - 1].split(" ");
      return `M${piece}L${last} ${bottom}L${first} ${bottom}Z`;
    })
    .join("");
}

/**
 * The last hour of one column of a series from `GET /api/metrics`, as a line. `response` is the whole answer. The
 * colour follows `value`, the figure shown next to the line; without it, the newest reading.
 *
 * `max="auto"` is for figures with no natural top, such as bytes. The top is a quarter above the largest reading, so
 * that a steady figure is not a solid block. They have no limits unless you pass some.
 *
 * `marks` are amounts to draw across it, `{kind: "request" | "limit", value}`. The top then makes room for them.
 *
 * It draws nothing when the hour holds no reading. The figure next to it must then say "no data" (S5).
 */
export function UsageLine({ series, field, response, value, max = 100, limits, label, marks = [], size = "cell" }) {
  const [width, height] = SIZES[size];
  const highest = Math.max((maxOf(series?.[field]) || 0.8) * 1.25, ...marks.map((mark) => mark.value * 1.08));
  const top = max === "auto" ? highest : max;
  const { d } = buildLinePath(series, field, {
    now: nowSeconds(response),
    windowSeconds: response?.window_seconds || 3600,
    intervalSeconds: pollSeconds(response),
    width,
    height: height - 2, // room for the stroke at 0 and at the top
    max: top,
  });
  if (!d) return null;
  const figure = value === undefined ? lastValue(series, field) : value;
  const tone = usageTone(figure, limits === undefined && max === "auto" ? null : limits);
  return (
    <svg
      class={`sp-line sp-line-${size} sp-t-${tone}`}
      viewBox={`0 -1 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${label || field}, last hour`}
    >
      <path class="sp-line-area" d={areaPath(d, height - 1)} />
      <path class="sp-line-stroke" d={d} />
      {marks.map((mark) => {
        const y = (height - 2) * (1 - mark.value / top);
        return <line key={mark.kind} class={`sp-line-mark sp-line-${mark.kind}`} x1="0" x2={width} y1={y} y2={y} />;
      })}
    </svg>
  );
}
