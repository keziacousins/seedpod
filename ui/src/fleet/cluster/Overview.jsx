import { Banner, Bars, Button, DataTable, Facts, Gauges, Section, useSlow } from "../../kit/index.js";
import { useMetrics } from "../../hooks/useMetrics.js";
import { PRESSURE_LIMITS, hasFigures, metricsUrl } from "../../lib/metrics.js";
import { formatWhen, timeLeft } from "../../lib/format.js";
import { machineUsage, metricsNotes, staleNote } from "../data.js";
import { clusterRequests } from "../resources.js";
import { ESTIMATE_NOTE, sizeFacts } from "../size.js";
import { currentDeployment, needsAttention, podRows, usageDetails } from "./rows.js";

const USAGE = [
  { key: "cpu", label: "CPU" },
  { key: "memory", label: "Memory" },
  { key: "swap", label: "Swap" },
  { key: "pressure", label: "Pressure", limits: PRESSURE_LIMITS },
];
const NODE_COLUMNS = [
  { key: "name", label: "Node", kind: "name", width: 180 },
  ...USAGE.map((column) => ({ ...column, kind: "usage", width: 150 })),
];
const ATTENTION_COLUMNS = [
  { key: "name", label: "Pod", kind: "name", width: 200 },
  { key: "state", label: "Status", width: 180 },
  { key: "restarts", label: "Restarts", width: 100 },
  { key: "node", label: "Node", width: 120 },
  { key: "namespace", label: "Namespace", width: 120 },
];

const FAILED = { failed: "This cluster failed", "destroy-failed": "This cluster could not be destroyed" };

/** "Loading" after 300 ms, for a first load that has nothing to show (E1). */
export function Loading() {
  const slow = useSlow(true);
  return (
    <p class="sp-intro" role="status">
      {slow ? "Loading" : ""}
    </p>
  );
}

function Usage({ metrics, now }) {
  const entry = metrics.data?.clusters?.[0];
  const figures = machineUsage(entry, metrics.data, metrics.loading);
  const details = usageDetails(entry);
  const notes = metricsNotes(metrics, now);
  if (entry && !hasFigures(entry.current) && entry.sampled_at) notes.push(`Last tried ${formatWhen(entry.sampled_at)}.`);
  return (
    <Section title="Usage, last hour">
      {metrics.loading ? (
        <Loading />
      ) : (
        <Gauges
          items={USAGE.map(({ key, label, limits }) => ({
            label: key === "pressure" ? "Memory pressure" : label,
            ...figures[key],
            limits,
            detail: details[key],
          }))}
        />
      )}
      {notes.map((text) => (
        <p key={text} class="sp-intro">
          {text}
        </p>
      ))}
    </Section>
  );
}

const NAMES = { cpu_millicores: "CPU", memory_bytes: "Memory" };

/** What the pods reserve on the nodes, beside what they use: whether the cluster is larger than it needs to be. */
function Requests({ pods, metrics }) {
  const found = clusterRequests(pods.data?.pods, metrics.data?.clusters?.[0]);
  if (!found) return null;
  const bar = (field, what, amount, { total, text }) => ({
    id: `${field}-${what}`,
    label: `${NAMES[field]} ${what}`,
    share: Math.min(1, amount / total),
    text: amount === null ? "no data" : text(amount, total),
    aside: amount === null ? "" : `${Math.round((amount / total) * 100)}%`, // over 100% when pods wait for room
  });
  const items = found.figures.flatMap((figure) => [
    bar(figure.field, "requested", figure.requested, figure),
    bar(figure.field, "used", figure.used, figure),
  ]);
  return (
    <Section title="Requested and used by pods">
      <Bars label="Requested and used by pods" items={items} />
      <p class="sp-intro">
        Out of what the nodes can give to pods.
        {found.open > 0 && ` ${found.open} ${found.open === 1 ? "pod requests" : "pods request"} no CPU or memory.`}
        {found.unread > 0 && ` ${found.unread} running ${found.unread === 1 ? "pod has" : "pods have"} no reading, so more is used than this shows.`}
      </p>
    </Section>
  );
}

function Nodes({ metrics }) {
  const entry = metrics.data?.clusters?.[0];
  const nodes = (entry?.nodes || []).map((node) => ({
    id: node.name,
    name: node.name,
    ...machineUsage(node, metrics.data, false),
  }));
  if (!nodes.length) return null;
  return (
    <Section title="Nodes">
      <DataTable label="Nodes" columns={NODE_COLUMNS} rows={nodes} embed />
    </Section>
  );
}

function Attention({ cluster, pods, metrics, links, id }) {
  if (cluster.status !== "active") {
    return (
      <Section title="Pods">
        <p class="sp-intro">Pods can only be read from an active cluster.</p>
      </Section>
    );
  }
  const rows = podRows(pods.data?.pods, metrics);
  const count = pods.data?.pods?.length;
  return (
    <Section
      title="Pods that need attention"
      action={<Button href={links.cluster(id, "pods")}>{count === undefined ? "All pods" : `All ${count} ${count === 1 ? "pod" : "pods"}`}</Button>}
    >
      <DataTable
        label="Pods that need attention"
        columns={ATTENTION_COLUMNS}
        rows={rows.filter(needsAttention)}
        hrefFor={(row) => links.pod(id, row.namespace, row.pod)}
        loading={pods.loading}
        error={pods.error && { message: `Could not read the pods: ${pods.error.message}`, onRetry: pods.reload, asOf: pods.asOf }}
        emptyText={count === 0 ? "This cluster has no pods." : "No pod needs attention."}
        embed
      />
    </Section>
  );
}

function Current({ deployment, links, id }) {
  const services = Object.keys(deployment.resolved_images || {});
  return (
    <Section title="Current deployment" action={<Button href={links.cluster(id, "deployments")}>All deployments</Button>}>
      <Facts
        items={[
          { label: "Deployment", value: deployment.deployment_id, href: `/deployments/${deployment.deployment_id}`, mono: true },
          { label: "Status", value: deployment.status[0].toUpperCase() + deployment.status.slice(1) },
          {
            label: "Profile",
            value: deployment.manifest_version,
            href: deployment.manifest_version && `/config/profiles/${encodeURIComponent(deployment.manifest_version)}`,
          },
          { label: "Requested", value: formatWhen(deployment.deployed_at) },
          { label: "Deployed by", value: deployment.deployed_by },
          { label: "Services", value: services.join(", ") },
          ...(deployment.failure_reason ? [{ label: "Error", value: deployment.failure_reason, tone: "fail" }] : []),
        ]}
      />
      {deployment.status === "deploying" && <p class="sp-intro">Deployment in progress. Waiting for the rollout to complete.</p>}
    </Section>
  );
}

/** The overview: the failure first (S6), facts, usage and short tables (L5). */
export function Overview({ id, cluster, pods, deployments, links, now, refreshError }) {
  const metrics = useMetrics(metricsUrl({ cluster: cluster.id }));
  const stale = staleNote(cluster);
  const gone = ["destroyed", "zombie", "unmanaged"].includes(cluster.status);
  const current = currentDeployment(deployments.data?.deployments);
  const { left, leftTone } = timeLeft(cluster.expires_at, now);
  const region = cluster.provider_config?.region;
  const healthShown = cluster.status === "active" || cluster.last_healthy_at;
  const facts = [
    ...(gone ? [] : [{ label: "Time left", value: left, tone: leftTone }]),
    { label: "Address", value: cluster.hostname, href: cluster.cluster_url, copy: cluster.cluster_url || undefined },
    ...(cluster.public_ip ? [{ label: "IP address", value: cluster.public_ip, mono: true, copy: true }] : []),
    { label: "Repository", value: cluster.repository },
    { label: "Branch", value: cluster.branch },
    { label: "Environment", value: cluster.environment },
    { label: "Provider", value: [cluster.provider, region].filter(Boolean).join(", ") },
    ...(healthShown
      ? [
          {
            label: "Health confirmed",
            value: cluster.last_healthy_at ? formatWhen(cluster.last_healthy_at) : "Never",
            tone: cluster.health_stale ? "warn" : undefined,
          },
        ]
      : []),
    ...(cluster.last_reconciled_at
      ? [{ label: "Last reconciled", value: formatWhen(cluster.last_reconciled_at), tone: cluster.reconciliation_stale ? "warn" : undefined }]
      : []),
    { label: "Created", value: formatWhen(cluster.created_at) },
    { label: "Origin", value: cluster.origin },
    ...sizeFacts(cluster),
    { label: "Cluster ID", value: cluster.id, mono: true, copy: true },
  ];
  return (
    <>
      {FAILED[cluster.status] && (
        <Banner
          title={FAILED[cluster.status]}
          text={cluster.failure_reason || "No reason was recorded."}
          action={<Button href={links.cluster(id, "history")}>See state history</Button>}
        />
      )}
      {refreshError && <Banner tone="warn" title="Could not refresh this cluster" text={refreshError.message} action={<Button onClick={refreshError.reload}>Try again</Button>} />}
      {stale && !gone && <Banner tone="warn" title={stale.text} text={stale.detail} />}
      <Facts items={facts} />
      {cluster.price_estimated && <p class="sp-intro">{ESTIMATE_NOTE}</p>}
      {cluster.hostname_source === "profile" && (
        <p class="sp-intro">
          The address is from the deployment profile. Seedpod made no DNS record for it, so it works only where your network
          knows it.
        </p>
      )}
      {!gone && <Usage metrics={metrics} now={now} />}
      {!gone && <Requests pods={pods} metrics={metrics} />}
      <Attention cluster={cluster} pods={pods} metrics={metrics} links={links} id={id} />
      <Nodes metrics={metrics} />
      {current && <Current deployment={current} links={links} id={id} />}
    </>
  );
}
