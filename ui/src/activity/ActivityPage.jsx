import { route as go } from "preact-router";
import { useMemo } from "preact/hooks";
import { useEventHistory } from "../hooks/useEventHistory.js";
import { Button, DataTable } from "../kit/index.js";
import { MAX_EVENTS } from "../lib/event-store.js";
import { useLive } from "../lib/useLive.js";
import { usePage } from "../shell/context.js";
import { GROUPS, eventRow } from "./model.js";
import { listUrl } from "./routes.js";
import { useKeepPlace } from "./useKeepPlace.js";
import { useNames } from "./useNames.js";

const Target = ({ about }) => {
  if (!about.length) return "–";
  const link = (item) => (
    <a class="sp-table-link" href={item.href} title={item.id}>
      {item.text}
    </a>
  );
  const [first, ...rest] = about;
  return (
    <div class="sp-table-two">
      <span class="sp-clip">
        {first.before}
        {link(first)}
      </span>
      {rest.map((item) => (
        <small class="sp-clip" key={item.href}>
          {item.before}
          {link(item)}
        </small>
      ))}
    </div>
  );
};

const COLUMNS = [
  { key: "name", label: "Event", kind: "name", width: 290 },
  { key: "target", label: "Target", kind: "text", width: 190, sortValue: (row) => row.targetName, render: (row) => <Target about={row.about} /> },
  { key: "detail", label: "Detail", kind: "text", width: 320, wrap: true },
  { key: "time", label: "Time", kind: "text", width: 100, sortValue: (row) => row.at, render: (row) => <span class="sp-num" title={row.exact}>{row.time}</span> },
];

// One width of its own less, so that the last but one takes what is left.
const WIDE = COLUMNS.map((column) => (column.key === "detail" ? { ...column, width: undefined } : column));

const NOT_STORED =
  "These are the live events since this tab opened, not a stored history. A reload empties the list, and events sent while disconnected are not here.";
// The server sends workflow events with no environment, so every key gets them.
const SCOPE = "A key for one environment gets the changes of that environment only. Workflow events come from every environment.";

const events = (count) => `${count} ${count === 1 ? "event" : "events"}`;

/** The live events of this tab. The group, the filter and the sort are in the URL (L8). */
export function ActivityPage({ route }) {
  const { list } = route;
  usePage({ crumbs: [{ label: "Activity" }] });
  const history = useEventHistory();
  const { names, missing } = useNames();
  const live = useLive();
  const rows = useMemo(() => history.events.map((event) => eventRow(event, names)), [history.events, names]);
  useKeepPlace(listUrl(list));

  const change = ({ sort, filter, group }) => go(listUrl({ show: group, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" }), true);

  const notes = [];
  if (history.paused) notes.push(`Paused. ${events(history.waiting)} waiting.`);
  if (live === "reconnecting") notes.push("Reconnecting. Events sent now will not show here.");
  if (history.dropped) notes.push(`Only the last ${MAX_EVENTS} events are kept: ${events(history.dropped)} older than these were dropped.`);
  if (missing.length) notes.push(`The names of ${missing.join(" and ")} could not be read, so IDs are shown.`);
  notes.push(NOT_STORED, SCOPE);

  return (
    <DataTable
      label="Filter events"
      columns={WIDE}
      groups={GROUPS}
      rows={rows}
      hrefFor={(row) => row.about[0]?.href}
      emptyText={GROUPS.find(({ id }) => id === list.show).empty}
      notes={notes}
      tools={
        <>
          <Button onClick={history.paused ? history.resume : history.pause}>
            {history.paused ? `Resume${history.waiting ? ` (${history.waiting} waiting)` : ""}` : "Pause"}
          </Button>
          <Button onClick={history.clear}>Clear</Button>
        </>
      }
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: list.show }}
      onViewChange={change}
    />
  );
}
