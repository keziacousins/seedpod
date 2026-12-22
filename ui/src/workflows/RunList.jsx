import { route as go } from "preact-router";
import { DataTable, Segments } from "../kit/index.js";
import { formatAgo, formatWhen } from "../lib/format.js";
import { RUN_GROUPS, shortId } from "./model.js";
import { listUrl, runUrl, stepUrl, timersUrl } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });

function Target({ row }) {
  const { deployment_id: deployment } = row.record;
  return (
    <div class="sp-table-two">
      <a class="sp-table-link sp-clip" href={row.on.href} title={row.on.name}>
        {row.on.name}
      </a>
      <small class="sp-clip">
        {deployment ? (
          <a class="sp-table-link" href={`/deployments/${encodeURIComponent(deployment)}`}>
            Deployment {shortId(deployment)}
          </a>
        ) : row.on.type === "instance" ? (
          "Instance"
        ) : (
          "Cluster"
        )}
      </small>
    </div>
  );
}

// Together they fit beside the nav at 1280 px.
const COLUMNS = [
  { key: "name", label: "Workflow", kind: "name", width: 240 },
  text("state", "Status", 160),
  text("target", "Target", 200, { render: (row) => <Target row={row} /> }),
  text("step", "Failed step", 240),
  text("took", "Duration", 110, { sortValue: (row) => row.tookSeconds }),
  text("started", "Started", 110, {
    sortValue: (row) => row.startedAt,
    render: (row) => {
      const at = row.record.started_at || row.record.created_at;
      return (
        <div class="sp-clip" title={formatWhen(at)}>
          {formatAgo(at, Date.now())}
        </div>
      );
    },
  }),
];

/** The choice between the two lists, at the right of the filter bar. */
export function ListSwitch({ value, timers, list }) {
  return (
    <Segments
      label="List"
      value={value}
      options={[
        { id: "runs", label: "Runs" },
        { id: "timers", label: "Timers", count: timers },
      ]}
      // The other list has other columns, so it starts with no filter and no sort.
      onChange={(id) => id !== value && go(id === "timers" ? timersUrl({}) : listUrl({ ...list, q: "", sort: "" }))}
    />
  );
}

/** The first level of the page. The group, the filter and the sort are in the URL (L8), and replace it. */
export function RunList({ data, route, links, cover }) {
  const { list, run, step } = route;
  const { runs, timers } = data;
  const change = ({ sort, filter, group }) => {
    const next = { show: group, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" };
    if (step) go(stepUrl(run.id, step.path, step.tab, next), true);
    else go(run ? runUrl(run.id, run.tab, next) : listUrl(next), true);
  };
  return (
    <DataTable
      label="Filter runs"
      columns={COLUMNS}
      groups={RUN_GROUPS}
      rows={runs.rows}
      selectedKey={run?.id}
      hrefFor={(row) => links.run(row.id)}
      cover={cover}
      tools={<ListSwitch value="runs" timers={timers.count} list={list} />}
      loading={runs.loading}
      error={runs.error}
      notes={runs.notes}
      emptyText={RUN_GROUPS.find(({ id }) => id === list.show).empty}
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: list.show }}
      onViewChange={change}
    />
  );
}
