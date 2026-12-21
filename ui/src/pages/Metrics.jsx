import { Card } from "../components/Card";
import { Table } from "../components/Table";
import { StatusBadge } from "../components/StatusBadge";
import { MetricsStatus, overviewCells } from "../components/MetricFigures";
import { useMetrics } from "../hooks/useMetrics";
import { metricsUrl } from "../lib/metrics";

// DR-0063: what every instance and cluster this key can see is using, now and for the last hour.
// The page asks again every 15 s while it is visible. A figure that could not be read says "no data".

const figureColumns = (response) => [
  { key: "cpu", label: "CPU", render: (_, row) => overviewCells(row, response).cpu },
  { key: "memory", label: "Memory", render: (_, row) => overviewCells(row, response).memory },
  { key: "swap", label: "Swap", render: (_, row) => overviewCells(row, response).swap },
  { key: "pressure", label: "Memory pressure", render: (_, row) => overviewCells(row, response).pressure },
];

const instanceColumns = (response) => [
  {
    key: "slug",
    label: "Instance",
    render: (slug, row) => <a className="figure-link" href={`/instances/${encodeURIComponent(row.id)}`}>{slug}</a>,
  },
  { key: "status", label: "Status", render: (s) => <StatusBadge status={s} /> },
  ...figureColumns(response),
];

const clusterColumns = (response) => [
  {
    key: "name",
    label: "Cluster",
    render: (name, row) => (
      <>
        <a className="figure-link" href={`/clusters/${encodeURIComponent(row.id)}`}>{name}</a>
        {row.nodes_total > 0 && (
          <div className="figure-detail">
            nodes reporting {row.nodes_reporting} of {row.nodes_total}
          </div>
        )}
      </>
    ),
  },
  { key: "status", label: "Status", render: (s) => <StatusBadge status={s} /> },
  ...figureColumns(response),
];

export function Metrics() {
  const metrics = useMetrics(metricsUrl());
  const { data, loading } = metrics;

  if (loading) return <div className="loading">Loading figures...</div>;

  return (
    <div className="page">
      <div className="page-header">
        <h2>Metrics</h2>
        {data && <span className="figure-detail">Last hour. Refreshes every {metrics.intervalSeconds} s.</span>}
      </div>
      <MetricsStatus metrics={metrics} />
      {data && (
        <>
          <Card title={`Instances (${data.instances.length})`}>
            <Table columns={instanceColumns(data)} data={data.instances} />
          </Card>
          <Card title={`Clusters (${data.clusters.length})`}>
            <Table columns={clusterColumns(data)} data={data.clusters} />
          </Card>
        </>
      )}
    </div>
  );
}
