import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "./Button.jsx";
import { FilterInput } from "./FilterInput.jsx";
import { Icon } from "./Icon.jsx";
import { Segments } from "./Segments.jsx";
import { StateMark } from "./StateMark.jsx";
import { Cell, NameCell } from "./table-cells.jsx";
import { age, longestFigure, matches, nextSort, sortRows } from "./table-data.js";
import { useSlow } from "./useSlow.js";

/** What a column with no width of its own counts for, when there is not room for them all. */
const FREE_COLUMN = 80;

/** The API's own words, a way to try again, and how old the rows still shown are (E4). */
function LoadError({ error, hasRows }) {
  const [, setTick] = useState(0);
  const dated = hasRows && error.asOf != null;
  const box = useRef(null);
  // When the error goes, its button goes with it. Focus on it moves to the filter, not to the page (K3).
  useLayoutEffect(
    () => () => {
      if (!box.current.contains(document.activeElement)) return;
      box.current.closest(".sp-table")?.querySelector(".sp-table-filter, .sp-table-sort")?.focus();
    },
    [],
  );
  useEffect(() => {
    if (!dated) return undefined;
    const timer = setInterval(() => setTick((tick) => tick + 1), 30000);
    return () => clearInterval(timer);
  }, [dated]);
  return (
    <div class="sp-table-error" ref={box}>
      <StateMark tone="fail" />
      <div>
        <p role="alert">{error.message}</p>
        {dated && <p class="sp-table-age">These rows are {age(error.asOf)} old.</p>}
      </div>
      {error.onRetry && <Button onClick={error.onRetry}>Try again</Button>}
    </div>
  );
}

/**
 * Every list is this table (C2).
 *
 * `columns`: `{key, label, kind: name|usage|text|mono|link|tags, width, sortValue, render, limits, wrap}`; the first is
 * the name. `wrap` shows a long text in full, on more lines. `groups`: `{id, label, test, columns, pending, unknown}`;
 * the first is chosen at the start. `pending` is for a group whose rows are read only when it is chosen: until they are
 * here it has no count, and shows "Loading". `unknown` is for one whose rows did not all come: it has no count, and never
 * says it is empty. The sort, the filter text and the group are `{sort: {key, dir: "asc"|"desc"}, filter, group}`, kept
 * here unless `view` and `onViewChange` are given. `notes` are sentences under the list, about something that is missing
 * in it.
 *
 * `cover` says how much of a list still shows beside a panel: all of it, the names, or the state marks (L2, L3).
 * `embed` is a short table inside an overview, with no filter bar and no scroll area of its own. `tools` are more
 * buttons of the filter bar, for the whole list. `flow` is a list with its filter bar inside a page that scrolls: as tall
 * as its rows, like `embed`.
 */
export function DataTable({
  label = "Filter",
  columns,
  rows = [],
  rowKey = "id",
  groups,
  selectedKey,
  hrefFor,
  onOpen,
  cover = "none",
  embed,
  flow,
  action,
  tools,
  loading,
  error,
  emptyText = "Nothing here yet.",
  notes = [],
  view,
  onViewChange,
}) {
  const [own, setOwn] = useState({});
  const current = view ?? own;
  const change = (part) => {
    const next = { ...current, ...part };
    if (!view) setOwn(next);
    onViewChange?.(next);
  };

  const filter = (!embed && current.filter) || "";
  const group = !embed && groups ? groups.find(({ id }) => id === current.group) || groups[0] : undefined;
  const shownColumns = group?.columns || columns;
  const inGroup = group ? rows.filter(group.test) : rows;
  const sorted = sortRows(
    inGroup.filter((row) => matches(row, shownColumns, filter)),
    shownColumns.find(({ key }) => key === current.sort?.key),
    current.sort?.dir,
  );

  // From the group's rows, not the filtered ones, so that typing moves no line.
  const figureChars = Object.fromEntries(
    shownColumns.filter(({ kind }) => kind === "usage").map(({ key }) => [key, longestFigure(inGroup, key)]),
  );

  const hasRows = rows.length > 0;
  const known = hasRows || (!loading && !error);
  const pending = Boolean(group?.pending);
  const unknown = Boolean(group?.unknown);
  const slow = useSlow(pending ? !error : Boolean(loading) && !hasRows);

  let note = null;
  if (slow) note = "Loading";
  else if (known && !loading && !pending && !sorted.length) {
    note = filter.trim() && hasRows ? `Nothing matches "${filter}".` : unknown ? null : emptyText;
  }

  const keyOf = typeof rowKey === "function" ? rowKey : (row) => row[rowKey];
  const stateWritten = cover === "none" && shownColumns.some(({ key }) => key === "state");
  const keepMarkSpace = rows.some((row) => row.tone && row.tone !== "none");
  const openable = Boolean(hrefFor || onOpen);

  /** A click anywhere on a row does what the name does. Links and buttons in the row keep their own click. */
  const openRow = (event, row) => {
    if (event.target.closest("a, button, input, label, select")) return;
    const href = hrefFor?.(row);
    if (href && (event.button === 1 || event.metaKey || event.ctrlKey || event.shiftKey)) {
      window.open(href, "_blank", "noopener");
    } else if (!event.button && !window.getSelection()?.toString()) {
      // With no handler, a click on the link itself lets the router follow it.
      if (onOpen) onOpen(row);
      else event.currentTarget.querySelector("a.sp-table-name")?.click();
    }
  };

  // Widths come from the columns (C1). A list scrolls sideways when they do not fit. A short table has no scroll area,
  // so there they become shares of its box (cqw) once their sum is wider than it. A covered list has one column.
  const fit = embed || flow;
  const total = shownColumns.reduce((sum, { width }) => sum + (width || FREE_COLUMN), 0);
  const widthOf = ({ width }) => {
    if (cover !== "none" || !width) return undefined;
    return { width: fit ? `min(${width}px, ${(100 * width) / total}cqw)` : `${width}px` };
  };
  const minWidth = cover === "none" && !fit ? { minWidth: `${total}px` } : undefined;

  // The line beside the names shows only while columns are under them (C6).
  const [aside, setAside] = useState(false);

  const classes = ["sp-table", aside && "sp-table-aside", fit && "sp-table-embed", flow && "sp-table-flow", cover !== "none" && `sp-table-${cover}`];

  return (
    <div class={classes.filter(Boolean).join(" ")}>
      {!embed && (
        <div class="sp-table-bar">
          <FilterInput class="sp-table-filter" label={label} value={filter} onChange={(text) => change({ filter: text })} />
          {groups && (
            <Segments
              label="Show"
              value={group.id}
              onChange={(id) => change({ group: id })}
              options={groups.map((option) => ({
                id: option.id,
                label: option.label,
                count: known && !option.pending && !option.unknown
                  ? rows.filter((row) => option.test(row) && matches(row, option.columns || columns, filter)).length
                  : undefined,
              }))}
            />
          )}
          <div class="sp-table-end">
            <span class="sp-table-count sp-num">
              {known &&
                !pending &&
                !(unknown && !inGroup.length) &&
                (sorted.length === inGroup.length
                  ? `${inGroup.length} ${inGroup.length === 1 ? "row" : "rows"}`
                  : `${sorted.length} of ${inGroup.length}`)}
            </span>
            {tools}
            {action && (
              <Button kind="primary" href={action.href} onClick={action.onClick}>
                {action.label}
              </Button>
            )}
          </div>
        </div>
      )}
      {error && <LoadError error={error} hasRows={hasRows} />}
      <div class="sp-table-scroll" onScroll={(event) => setAside(event.currentTarget.scrollLeft > 0)}>
        <table style={minWidth} aria-label={fit ? label : undefined} aria-busy={loading ? "true" : undefined}>
          <thead>
            <tr>
              {shownColumns.map((column) => {
                const dir = current.sort?.key === column.key ? current.sort.dir : null;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    style={widthOf(column)}
                    aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <button
                      type="button"
                      class="sp-table-sort"
                      title={column.label}
                      onClick={() => change({ sort: nextSort(current.sort, column) })}
                    >
                      <span class="sp-clip">{column.label}</span>
                      {dir && <Icon name={dir === "asc" ? "up" : "down"} />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const key = keyOf(row);
              const selected = selectedKey != null && key === selectedKey;
              const rowClass = [openable && "sp-table-openable", selected && "sp-selected"].filter(Boolean).join(" ");
              return (
                <tr
                  key={key}
                  class={rowClass || undefined}
                  aria-current={selected ? "true" : undefined}
                  onClick={openable ? (event) => openRow(event, row) : undefined}
                  onAuxClick={openable ? (event) => event.button === 1 && openRow(event, row) : undefined}
                >
                  {shownColumns.map((column, i) => (
                    <td key={column.key}>
                      {i ? (
                        <Cell column={column} row={row} figureChars={figureChars[column.key]} />
                      ) : (
                        <NameCell
                          column={column}
                          row={row}
                          href={hrefFor?.(row)}
                          onOpen={onOpen}
                          cover={cover}
                          labelMark={!stateWritten}
                          keepMarkSpace={keepMarkSpace}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        <div role="status" class={note ? "sp-table-note" : undefined}>
          {note}
        </div>
      </div>
      {!embed && (
        <div aria-live="polite" class={notes.length ? "sp-table-foot" : undefined}>
          {notes.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
    </div>
  );
}
