import { formatPercent, NO_DATA, num } from "../lib/metrics.js";
import { UsageLine, usageTone } from "./UsageLine.jsx";

/**
 * Large figures, each with the line of its last hour. An item is `{label, detail?}` and the parts of a table's usage
 * cell: `{value, text?, series?, field?, response?, max?, limits?}`. A missing value says "no data" (S5).
 * It then hides the detail too, unless `keepDetail` says that the detail does not come from the reading.
 * `flat` is for figures with no history, so there is no room for a line.
 */
export function Gauges({ items, flat }) {
  const detailed = items.some((item) => item.detail);
  return (
    <div class="sp-gauges">
      {items.map(({ label, detail, keepDetail, value, text, series, field, response, max, limits, marks }) => {
        const figure = num(value);
        const known = figure !== null;
        const tone = usageTone(figure, limits === undefined && max === "auto" ? null : limits);
        const colour = !known ? " sp-t-none" : tone === "none" ? "" : ` sp-t-${tone}`;
        return (
          <div key={label} class="sp-gauge">
            <span class="sp-gauge-label">{label}</span>
            <span class={`sp-gauge-value sp-num${colour}`}>{known ? (text ?? formatPercent(figure)) : NO_DATA}</span>
            {detailed && <span class="sp-gauge-detail sp-num">{known || keepDetail ? detail : ""}</span>}
            {!flat && (
              <div class="sp-gauge-line">
                {known && series && (
                  <UsageLine
                    size="gauge"
                    series={series}
                    field={field}
                    response={response}
                    value={figure}
                    max={max}
                    limits={limits}
                    marks={marks}
                    label={label}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
