import { Card } from "./Card";
import { Table } from "./Table";
import { FigureCell, MachineFigures, MetricsStatus, WorkloadFigures, overviewCells } from "./MetricFigures";
import { useMetrics } from "../hooks/useMetrics";
import { NO_DATA, formatBytes, formatMillicores, metricsUrl } from "../lib/metrics";

/**
 * "Usage" cards for the detail pages (DR-0063). Each asks `GET /api/metrics` for its one item and refreshes
 * itself every 15 s while the page is visible. A failure here never replaces the page: the card says so.
 */

function UsageCard({ metrics, children }) {
  return (
    <Card title="Usage, last hour">
      <MetricsStatus metrics={metrics} />
      {metrics.loading && <div className="loading">Loading figures...</div>}
      {!metrics.loading && metrics.data && children}
    </Card>
  );
}

export function InstanceUsage({ instanceId }) {
  const metrics = useMetrics(metricsUrl({ instance: instanceId }));
  const entry = metrics.data && metrics.data.instances[0];
  return (
    <UsageCard metrics={metrics}>
      <MachineFigures entry={entry} response={metrics.data} kind="instance" />
    </UsageCard>
  );
}

const nodeColumns = (response) => [
  { key: "name", label: "Node" },
  { key: "cpu", label: "CPU", render: (_, row) => overviewCells(row, response).cpu },
  { key: "memory", label: "Memory", render: (_, row) => overviewCells(row, response).memory },
  { key: "swap", label: "Swap", render: (_, row) => overviewCells(row, response).swap },
  { key: "pressure", label: "Memory pressure", render: (_, row) => overviewCells(row, response).pressure },
];

export function ClusterUsage({ clusterId }) {
  const metrics = useMetrics(metricsUrl({ cluster: clusterId }));
  const entry = metrics.data && metrics.data.clusters[0];
  return (
    <UsageCard metrics={metrics}>
      {entry && (
        <p className="figure-detail">
          Nodes reporting: {entry.nodes_reporting} of {entry.nodes_total}
        </p>
      )}
      <MachineFigures entry={entry} response={metrics.data} />
      {entry && entry.nodes && entry.nodes.length > 0 && (
        <>
          <h4 className="usage-subtitle">Nodes</h4>
          <Table columns={nodeColumns(metrics.data)} data={entry.nodes} keyField="name" />
        </>
      )}
    </UsageCard>
  );
}

const workloadCell = (field, format, label) => (_, row, response) => (
  <FigureCell text={format(row.current && row.current[field])} series={row.series} field={field} response={response} label={label} max="auto" />
);

const containerColumns = (response) => [
  { key: "name", label: "Container" },
  { key: "cpu", label: "CPU", render: (_, row) => workloadCell("cpu_millicores", formatMillicores, "CPU")(_, row, response) },
  { key: "memory", label: "Memory", render: (_, row) => workloadCell("memory_bytes", formatBytes, "Memory")(_, row, response) },
  { key: "swap", label: "Swap", render: (_, row) => workloadCell("swap_bytes", formatBytes, "Swap")(_, row, response) },
];

function findPod(data, namespace, podName) {
  const cluster = data && data.clusters[0];
  return cluster && cluster.pods && cluster.pods.find((p) => p.namespace === namespace && p.name === podName);
}

export function PodUsage({ clusterId, namespace, podName }) {
  const metrics = useMetrics(metricsUrl({ cluster: clusterId, namespace, pod: podName }));
  const pod = findPod(metrics.data, namespace, podName);
  return (
    <UsageCard metrics={metrics}>
      {pod ? (
        <WorkloadFigures entry={pod} response={metrics.data} />
      ) : (
        <div className="metric-nodata-block">{NO_DATA}. The cluster has no figures for this pod.</div>
      )}
      {pod && pod.containers.length > 0 && (
        <>
          <h4 className="usage-subtitle">Containers</h4>
          <Table columns={containerColumns(metrics.data)} data={pod.containers} keyField="name" />
        </>
      )}
    </UsageCard>
  );
}

export function ContainerUsage({ clusterId, namespace, podName, containerName }) {
  const metrics = useMetrics(metricsUrl({ cluster: clusterId, namespace, pod: podName }));
  const pod = findPod(metrics.data, namespace, podName);
  const container = pod && pod.containers.find((c) => c.name === containerName);
  return (
    <UsageCard metrics={metrics}>
      {container ? (
        <WorkloadFigures entry={container} response={metrics.data} />
      ) : (
        <div className="metric-nodata-block">{NO_DATA}. The cluster has no figures for this container.</div>
      )}
    </UsageCard>
  );
}
