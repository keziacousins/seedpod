import { route as go } from "preact-router";
import { DataTable } from "../kit/index.js";
import { clusterUrl } from "../fleet/routes.js";
import { isCurrent, isFailed } from "./model.js";
import { deploymentUrl, listUrl } from "./routes.js";

const text = (key, label, width, more) => ({ key, label, kind: "text", width, ...more });

const COLUMNS = [
  { key: "name", label: "Deployment", kind: "name", width: 220 },
  text("state", "Status", 140),
  text("cluster", "Cluster", 260, {
    render: (row) =>
      row.clusterKnown ? (
        <a class="sp-table-link sp-clip" href={clusterUrl(row.record.cluster_id)} title={row.cluster}>
          {row.cluster}
        </a>
      ) : (
        <div class="sp-clip" title={row.record.cluster_id}>
          {row.cluster}
        </div>
      ),
  }),
  text("environment", "Environment", 140),
  text("by", "Deployed by", 160),
  text("deployed", "Requested", 180, { sortValue: (row) => row.deployedAt }),
];

/** The first level of the page. The group, the filter and the sort are in the URL (L8), and replace it. */
export function DeploymentList({ data, route, links, cover }) {
  const { list, deployment } = route;
  const groups = [
    { id: "current", label: "Current", test: (row) => isCurrent(row.record), unknown: data.unknown.current, empty: "There are no current deployments." },
    { id: "failed", label: "Failed", test: (row) => isFailed(row.record), unknown: data.unknown.current, empty: "No deployment has failed." },
    {
      id: "all",
      label: "All",
      test: () => true,
      pending: list.show === "all" ? data.historyPending : true,
      unknown: data.unknown.all,
      empty: "There are no deployments yet.",
    },
  ];
  const change = ({ sort, filter, group }) => {
    const next = { show: group, q: filter, sort: sort?.key || "", dir: sort?.dir || "asc" };
    go(deployment ? deploymentUrl(deployment.id, deployment.tab, next) : listUrl(next), true);
  };
  return (
    <DataTable
      label="Filter deployments"
      columns={COLUMNS}
      groups={groups}
      rows={data.rows}
      selectedKey={deployment?.id}
      hrefFor={(row) => links.deployment(row.id)}
      cover={cover}
      loading={data.loading}
      error={data.error && { ...data.error, onRetry: data.reload }}
      notes={data.notes}
      emptyText={groups.find(({ id }) => id === list.show).empty}
      view={{ sort: list.sort ? { key: list.sort, dir: list.dir } : undefined, filter: list.q, group: list.show }}
      onViewChange={change}
    />
  );
}
