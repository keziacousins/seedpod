import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { PRESSURE_LIMITS } from "../lib/metrics.js";
import { urlId } from "./data.js";
import { GROUPS, urlOf } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });
const usage = (key, label, more) => ({ key, label, kind: "usage", width: 146, ...more });

const NAME = { key: "name", label: "Name", kind: "name", width: 248 };
const STATUS = text("state", "Status", 138);
const CPU = usage("cpu", "CPU");
const MEMORY = usage("memory", "Memory");
const ADDRESS = { key: "address", label: "Address", kind: "link", width: 184 };
const timeLeft = (width) => text("left", "Time left", width, { sortValue: (row) => row.leftMinutes });

const ALL = [NAME, STATUS, CPU, MEMORY, usage("swap", "Swap"), usage("pressure", "Pressure", { limits: PRESSURE_LIMITS }), ADDRESS, timeLeft()];
const CLUSTERS = [NAME, STATUS, CPU, MEMORY, text("repository", "Repository", 150), text("branch", "Branch", 110), ADDRESS, timeLeft()];
const INSTANCES = [
  NAME,
  STATUS,
  CPU,
  MEMORY,
  text("size", "Size", 130, { sortValue: (row) => row.record.memory_mb }),
  text("price", "Price", 90, { sortValue: (row) => row.record.hourly_price }),
  text("address", "Address", 120),
  timeLeft(100),
  text("hard", "Hard limit", undefined, { sortValue: (row) => row.hardMinutes }),
];

const GROUP = {
  all: { label: "All", test: (row) => !row.gone, empty: "There are no clusters or instances yet." },
  clusters: { label: "Clusters", test: (row) => !row.gone && row.kind === "cluster", columns: CLUSTERS, empty: "There are no clusters." },
  instances: { label: "Instances", test: (row) => !row.gone && row.kind === "instance", columns: INSTANCES, empty: "There are no instances." },
  attention: { label: "Needs attention", test: (row) => row.attention, empty: "Nothing needs attention." },
  destroyed: { label: "Destroyed", test: (row) => row.gone, empty: "Nothing has been destroyed." },
};

/**
 * The first level of the page. The group, the filter and the sort are in the URL (L8), and replace it, so that Back
 * closes what was opened and does not undo letters one by one.
 */
export function FleetList({ fleet, route, links, selected, cover, onCreate }) {
  const { list } = route;
  const groups = GROUPS.map((id) => ({ id, ...GROUP[id], pending: id === "destroyed" && fleet.gonePending, unknown: fleet.unknown[id] }));
  const change = ({ sort, filter, group }) =>
    go(urlOf({ ...route, list: { ...list, show: group, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" } }), true);
  return (
    <DataTable
      label="Filter fleet"
      columns={ALL}
      groups={groups}
      rows={fleet.rows}
      selectedKey={selected?.id}
      hrefFor={(row) => links[row.kind](urlId(row))}
      cover={cover}
      action={{ label: "Create instance", onClick: onCreate }}
      loading={fleet.loading}
      error={fleet.error && { ...fleet.error, onRetry: fleet.reload }}
      notes={fleet.notes}
      emptyText={GROUP[list.show].empty}
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: list.show }}
      onViewChange={change}
    />
  );
}
