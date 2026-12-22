import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { ListSwitch } from "./RunList.jsx";
import { timersUrl } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });

const COLUMNS = [
  { key: "name", label: "Cluster or instance", kind: "name", width: 240 },
  text("due", "Due", 180, { sortValue: (row) => row.fireAt }),
  text("action", "What happens", 460, { wrap: true }),
  text("at", "At", 180, { sortValue: (row) => row.fireAt }),
];

/** The timers that are set, soonest first. A row leads to its cluster or instance. */
export function TimerList({ data, route }) {
  const { list } = route;
  const { timers } = data;
  return (
    <DataTable
      label="Filter timers"
      columns={COLUMNS}
      rows={timers.rows}
      hrefFor={(row) => row.href}
      tools={<ListSwitch value="timers" timers={timers.count} list={list} />}
      loading={timers.loading}
      error={timers.error}
      notes={timers.notes}
      emptyText="No timer is set."
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q }}
      onViewChange={({ sort, filter }) => go(timersUrl({ q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" }), true)}
    />
  );
}
