/** The four lists of a cluster. Each is the whole body of the panel, with one scroll area (L1, L4). */
import { DataTable } from "../../kit/index.js";
import { useMetrics } from "../../hooks/useMetrics.js";
import { metricsUrl } from "../../lib/metrics.js";
import { metricsNotes } from "../data.js";
import { auditRows, deploymentRows, eventRows, needsAttention, podRows, restoreRows } from "./rows.js";

const column = (key, label, width, more) => ({ key, label, width, ...more });
const named = (label, width) => column("name", label, width, { kind: "name" });

const failed = (resource, what) =>
  resource.error && { message: `Could not read the ${what}: ${resource.error.message}`, onRetry: resource.reload, asOf: resource.asOf };

const unreachable = (what) => `${what} can only be read from an active cluster.`;

const POD_COLUMNS = [
  named("Pod", 200),
  column("state", "Status", 142),
  column("cpu", "CPU", 78, { kind: "usage" }),
  column("memory", "Memory", 92, { kind: "usage" }),
  column("ready", "Ready", 60),
  column("restarts", "Restarts", 76),
  column("node", "Node", 90),
  column("namespace", "Namespace", 94),
  column("image", "Image", 170, { kind: "mono" }),
];
const POD_GROUPS = [
  { id: "all", label: "All", test: () => true },
  { id: "app", label: "App", test: (row) => row.namespace === "default" }, // where Seedpod deploys
  { id: "attention", label: "Needs attention", test: needsAttention },
];

export function PodsTab({ cluster, pods, links, id, cover, selected, view, onViewChange }) {
  const metrics = useMetrics(metricsUrl({ cluster: cluster?.id || id }));
  const active = !cluster || cluster.status === "active";
  return (
    <DataTable
      label="Filter pods"
      columns={POD_COLUMNS}
      groups={POD_GROUPS}
      rows={podRows(pods.data?.pods, metrics)}
      hrefFor={(row) => links.pod(id, row.namespace, row.pod)}
      selectedKey={selected}
      cover={cover}
      view={view}
      onViewChange={onViewChange}
      loading={active && (!cluster || pods.loading)}
      error={failed(pods, "pods")}
      emptyText={active ? "This cluster has no pods." : unreachable("Pods")}
      notes={pods.data ? metricsNotes(metrics, Date.now()) : []}
    />
  );
}

const profileHref = (name) => `/config/profiles/${encodeURIComponent(name)}`;
const DEPLOYMENT_COLUMNS = [
  named("Deployment", 130),
  column("state", "Status", 110),
  column("profile", "Profile", 170, {
    render: (row) =>
      row.profile ? (
        <a class="sp-table-link sp-clip" href={profileHref(row.profile)} title={row.profile}>
          {row.profile}
        </a>
      ) : (
        "–"
      ),
  }),
  column("services", "Services", 210, { kind: "tags" }),
  column("by", "Deployed by", 130),
  column("deployed", "Requested", 100, { sortValue: (row) => row.deployedAt }),
];

export function DeploymentsTab({ deployments, now, view, onViewChange }) {
  return (
    <DataTable
      label="Filter deployments"
      columns={DEPLOYMENT_COLUMNS}
      rows={deploymentRows(deployments.data?.deployments, now)}
      hrefFor={(row) => `/deployments/${encodeURIComponent(row.id)}`}
      view={view}
      onViewChange={onViewChange}
      loading={deployments.loading}
      error={failed(deployments, "deployments")}
      emptyText="This cluster has no deployments."
    />
  );
}

const eventColumns = (links, id) => [
  named("Reason", 200),
  column("type", "Type", 80),
  column("object", "Object", 218, {
    render: (row) =>
      row.pod ? (
        <a class="sp-table-link sp-clip" href={links.pod(id, row.pod.namespace, row.pod.name)} title={row.object}>
          {row.object}
        </a>
      ) : (
        <div class="sp-clip" title={row.object}>
          {row.object}
        </div>
      ),
  }),
  column("message", "Message", 330, { wrap: true }),
  column("count", "Count", 66),
  column("when", "Last seen", 96, { sortValue: (row) => row.whenAt }),
];
const EVENT_GROUPS = [
  { id: "all", label: "All", test: () => true },
  { id: "warnings", label: "Warnings", test: (row) => row.tone === "warn" },
];

export function EventsTab({ cluster, events, links, id, now, view, onViewChange }) {
  const active = !cluster || cluster.status === "active";
  return (
    <DataTable
      label="Filter events"
      columns={eventColumns(links, id)}
      groups={EVENT_GROUPS}
      rows={eventRows(events.data?.events, now)}
      hrefFor={(row) => row.pod && links.pod(id, row.pod.namespace, row.pod.name)}
      view={view}
      onViewChange={onViewChange}
      loading={active && (!cluster || events.loading)}
      error={failed(events, "events")}
      emptyText={active ? "This cluster has no events." : unreachable("Events")}
    />
  );
}

const CHANGE_COLUMNS = [
  named("State", 190),
  column("from", "From", 130),
  column("actor", "Actor", 150),
  column("reason", "Reason", 260),
  column("when", "Time", 160, { sortValue: (row) => row.whenAt }),
];
const RESTORE_COLUMNS = [
  named("Snapshot", 190),
  column("status", "Status", 110),
  column("branch", "Branch", 120),
  column("services", "Services", 80),
  column("by", "Started by", 140),
  column("when", "Time", 160, { sortValue: (row) => row.whenAt }),
];

/** State changes and snapshot restores, as two groups of one table. */
export function HistoryTab({ audit, restores, view, onViewChange }) {
  const rows = [...auditRows(audit.data?.audit), ...restoreRows(restores.data?.restore_history)];
  const group = view?.group === "restores" ? "restores" : "changes";
  const shown = group === "restores" ? restores : audit;
  const what = group === "restores" ? "snapshot restores" : "state history";
  return (
    <DataTable
      label="Filter history"
      columns={CHANGE_COLUMNS}
      groups={[
        { id: "changes", label: "State changes", test: (row) => row.kind === "change" },
        {
          id: "restores",
          label: "Snapshot restores",
          test: (row) => row.kind === "restore",
          columns: RESTORE_COLUMNS,
          pending: restores.data === null,
        },
      ]}
      rows={rows}
      hrefFor={(row) => row.snapshot && `/snapshots/${encodeURIComponent(row.snapshot)}`}
      view={view}
      onViewChange={onViewChange}
      loading={shown.loading}
      error={failed(shown, what)}
      emptyText={group === "restores" ? "No snapshot was restored into this cluster." : "This cluster has no state history."}
    />
  );
}
