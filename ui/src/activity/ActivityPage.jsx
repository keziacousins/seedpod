import { route as go } from "preact-router";
import { useEffect, useMemo, useState } from "preact/hooks";
import { useEventHistory } from "../hooks/useEventHistory.js";
import { Button, DataTable } from "../kit/index.js";
import { matches } from "../kit/table-data.js";
import { MAX_EVENTS } from "../lib/event-store.js";
import { useLive } from "../lib/useLive.js";
import { usePage } from "../shell/context.js";
import { GROUPS, activityNotes, emptyText, eventRow } from "./model.js";
import { listUrl } from "./routes.js";
import { useKeepPlace } from "./useKeepPlace.js";
import { useNames } from "./useNames.js";

// The clip is on the link itself, so that a long name ends in "…".
const link = (item) => (
  <a class="sp-table-link sp-clip" href={item.href} title={`${item.text}, ${item.id}`}>
    {item.before}
    {item.text}
  </a>
);

const Target = ({ about }) => {
  if (!about.length) return "–";
  const [first, ...rest] = about;
  return (
    <div class="sp-table-two">
      <div>{link(first)}</div>
      {rest.map((item) => (
        <small key={item.href}>{link(item)}</small>
      ))}
    </div>
  );
};

/** Detail takes what is left, so in a narrow window the others are narrower. */
const columns = ([name, target, time]) => [
  { key: "name", label: "Event", kind: "name", width: name },
  { key: "target", label: "Target", kind: "text", width: target, sortValue: (row) => row.targetName, render: (row) => <Target about={row.about} /> },
  { key: "detail", label: "Detail", kind: "text", wrap: true },
  { key: "time", label: "Time", kind: "text", width: time, sortValue: (row) => row.at, render: (row) => <span class="sp-num" title={row.exact}>{row.time}</span> },
];
const WIDE = columns([290, 190, 100]);
const NARROW = columns([260, 150, 90]);
const narrowQuery = () => window.matchMedia("(max-width: 1100px)");

function useColumns() {
  const [narrow, setNarrow] = useState(() => narrowQuery().matches);
  useEffect(() => {
    const query = narrowQuery();
    const follow = () => setNarrow(query.matches);
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
  return narrow ? NARROW : WIDE;
}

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

  const shownColumns = useColumns();
  const group = GROUPS.find(({ id }) => id === list.show);
  const shown = rows.filter((row) => group.test(row) && matches(row, shownColumns, list.q));
  const notes = activityNotes({ ...history, live, limit: MAX_EVENTS, missing, shown });

  return (
    <DataTable
      label="Filter events"
      columns={shownColumns}
      groups={GROUPS}
      rows={rows}
      hrefFor={(row) => row.about[0]?.href}
      emptyText={emptyText(list.show, live)}
      notes={notes}
      tools={
        <>
          <Button onClick={history.paused ? history.resume : history.pause}>
            {history.paused ? "Resume" : "Pause"}
          </Button>
          <Button onClick={history.clear}>Clear</Button>
        </>
      }
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: list.show }}
      onViewChange={change}
    />
  );
}
