import { onPlainClick } from "./link.js";
import { StateMark } from "./StateMark.jsx";
import { UsageLine, usageTone } from "./UsageLine.jsx";
import { isWebAddress, linkText, usageText } from "./table-data.js";
import { num } from "../lib/metrics.js";

const DASH = "–";

/**
 * The first column (C3). It is a link when the row has an address, else a button when it can be opened, so a row
 * can always be opened from the keyboard (K1). A `mono` column writes the name as an identifier. In the strip of marks
 * only the mark shows, and the name is its label.
 */
export function NameCell({ column, row, href, onOpen, cover, labelMark, keepMarkSpace }) {
  const content = (
    <>
      {row.tone && row.tone !== "none" ? (
        <StateMark tone={row.tone} label={labelMark ? row.state : undefined} />
      ) : (
        keepMarkSpace && <span class="sp-table-nomark" />
      )}
      <span class="sp-table-two">
        {column.kind === "mono" ? (
          <span class="sp-mono sp-clip">{row.name}</span>
        ) : (
          <b class="sp-clip">{row.name}</b>
        )}
        {row.sub && <small class="sp-clip">{row.sub}</small>}
      </span>
    </>
  );
  const props = {
    class: "sp-table-name",
    title: row.state ? `${row.name}, ${row.state}` : row.name,
    "aria-label": cover === "marks" ? row.name : undefined,
  };
  if (href) {
    return (
      <a {...props} href={href} onClick={onPlainClick(onOpen && (() => onOpen(row)))}>
        {content}
      </a>
    );
  }
  if (onOpen) {
    return (
      <button {...props} type="button" onClick={() => onOpen(row)}>
        {content}
      </button>
    );
  }
  return <div {...props}>{content}</div>;
}

/** `figureChars` is the longest figure of the column, so that its figures and lines line up. */
function UsageCell({ column, row, figureChars }) {
  const usage = row[column.key];
  const value = num(usage?.value);
  const limits = column.limits ?? (usage?.max === "auto" ? null : undefined);
  const tone = value === null ? "none" : usageTone(value, limits);
  const line = value !== null && usage.series?.[usage.field]?.some((reading) => num(reading) !== null);
  const classes = [
    "sp-num",
    line && "sp-table-figure",
    (value === null || tone !== "none") && `sp-t-${tone}`,
  ];
  return (
    <div class="sp-table-usage" title={usageText(usage)}>
      <span class={classes.filter(Boolean).join(" ")} style={line ? { minWidth: `max(42px, ${figureChars}ch)` } : undefined}>
        {usageText(usage)}
      </span>
      {line && (
        <UsageLine
          series={usage.series}
          field={usage.field}
          response={usage.response}
          max={usage.max}
          value={value}
          limits={limits}
          label={column.label}
        />
      )}
    </div>
  );
}

/** Every column but the first. A row may give a tone for a text cell as `<key>Tone`. */
export function Cell({ column, row, figureChars }) {
  if (column.render) return column.render(row);
  if (column.kind === "usage") return <UsageCell column={column} row={row} figureChars={figureChars} />;
  const value = row[column.key];
  if (column.kind === "link" && value?.href && isWebAddress(value.href)) {
    return (
      <a class="sp-table-link sp-clip" href={value.href} title={value.text} target="_blank" rel="noopener">
        {value.text}
      </a>
    );
  }
  if (column.kind === "tags" && value?.length) {
    return (
      <div class="sp-table-tags" title={value.join(", ")}>
        {value.map((tag) => (
          <span key={tag} class="sp-tag">
            {tag}
          </span>
        ))}
      </div>
    );
  }
  const text = column.kind === "tags" ? "" : column.kind === "link" ? linkText(value) : value;
  const shown = text === undefined || text === null || text === "" ? DASH : String(text);
  const tone = row[`${column.key}Tone`];
  const classes = ["sp-clip", column.kind === "mono" && "sp-mono", tone && `sp-t-${tone}`];
  return (
    <div class={classes.filter(Boolean).join(" ")} title={shown}>
      {shown}
    </div>
  );
}
