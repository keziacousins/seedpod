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
  const state = [row.state, row.stateNote?.text].filter(Boolean).join(", ");
  const content = (
    <>
      {row.tone && row.tone !== "none" ? (
        <StateMark tone={row.tone} label={labelMark ? state : undefined} />
      ) : (
        keepMarkSpace && <span class="sp-table-nomark" />
      )}
      <span class="sp-table-two">
        {column.kind === "mono" ? (
          <span class="sp-mono sp-clip">{row.name}</span>
        ) : (
          <b class={column.wrap ? "sp-table-wrap" : "sp-clip"}>{row.name}</b>
        )}
        {row.sub && <small class="sp-clip">{row.sub}</small>}
      </span>
    </>
  );
  const props = {
    class: "sp-table-name",
    title: state ? `${row.name}, ${state}` : row.name,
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

/**
 * Empty while the figures are read for the first time (`pending`), since "no data" is an answer (S5). `figureChars` is the
 * longest figure of the column, so that its figures and lines line up. A `detail` is a second line under the figure. */
function UsageCell({ column, row, figureChars }) {
  const usage = row[column.key];
  if (usage?.pending) return null;
  const value = num(usage?.value);
  const limits = usage?.limits ?? column.limits ?? (usage?.max === "auto" ? null : undefined);
  const tone = value === null ? "none" : usageTone(value, limits);
  const line = value !== null && usage.series?.[usage.field]?.some((reading) => num(reading) !== null);
  const classes = [
    "sp-num",
    line && "sp-table-figure",
    (value === null || tone !== "none") && `sp-t-${tone}`,
  ];
  const figure = (
    <div class="sp-table-usage" title={[usageText(usage), usage?.detail].filter(Boolean).join(" ")}>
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
  if (!usage?.detail) return figure;
  return (
    <div class="sp-table-two">
      {figure}
      <small class="sp-clip sp-num">{usage.detail}</small>
    </div>
  );
}

/**
 * Every column but the first. A row may give a tone for a text cell as `<key>Tone`, and a warning under its text as
 * `<key>Note`: `{text, detail}`, with the detail as its tooltip.
 */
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
  const classes = [column.wrap ? "sp-table-wrap" : "sp-clip", column.kind === "mono" && "sp-mono", tone && `sp-t-${tone}`];
  const cell = (
    <div class={classes.filter(Boolean).join(" ")} title={column.wrap ? undefined : shown}>
      {shown}
    </div>
  );
  const note = row[`${column.key}Note`];
  if (!note) return cell;
  return (
    <div class="sp-table-two">
      {cell}
      <small class="sp-clip sp-t-warn" title={note.detail || note.text}>
        {note.text}
      </small>
    </div>
  );
}
