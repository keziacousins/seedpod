/** What the Fleet page shows, made from what the API sends. No requests and no clock in here. */
import { stateOf } from "../kit/state.js";
import { PRESSURE_LIMITS, formatPercent, isStale, num, swapText, toneFor } from "../lib/metrics.js";
import { formatLeft, sentence, timeLeft } from "../lib/format.js";
import { perHour } from "../lib/money.js";

const MINUTE = 60000;
const SOON = 60; // minutes: less time left than this is a warning

/** Clusters the API leaves out unless it is asked for destroyed ones. */
const GONE = ["destroyed", "zombie", "unmanaged"];

/**
 * The four usage figures of a machine: a cluster, a node or an instance. `entry` is its part of `/api/metrics` and
 * `response` the whole answer. While the first answer is awaited (`pending`), the cells are blank.
 */
export function machineUsage(entry, response, pending) {
  const current = entry?.current;
  const figure = (field, text = formatPercent) => {
    if (pending) return { pending: true };
    const value = num(current?.[field]);
    return { value, text: value === null ? undefined : text(value), series: entry?.series, field, response, max: 100 };
  };
  const swap = figure("swap_percent");
  // A machine without swap is an answer too (S5).
  if (current?.swap_total_bytes === 0) Object.assign(swap, { value: 0, text: swapText(current) });
  return { cpu: figure("cpu_percent"), memory: figure("memory_percent"), swap, pressure: figure("pressure_percent") };
}

/**
 * Seedpod cannot see this cluster at the moment, so its state is what it was. Null when it can. `reconciliation_stale`
 * is about the machines at the provider, `health_stale` about the cluster itself.
 */
export function staleNote(cluster) {
  if (cluster.reconciliation_stale) {
    return { text: "State not confirmed", detail: "Seedpod cannot reach the provider, so this state may be old." };
  }
  if (cluster.health_stale) {
    return { text: "Health not confirmed", detail: "Seedpod could not check the health of this cluster recently." };
  }
  return null;
}

/** `{tone, state, stateNote}` of a cluster. A stale one that looked well gets the warning mark. */
export function clusterState(cluster) {
  const { tone, label } = stateOf("cluster", cluster.status);
  const note = GONE.includes(cluster.status) ? null : staleNote(cluster);
  return { tone: note && tone !== "fail" ? "warn" : tone, state: label, stateNote: note };
}

/** Close to running out of memory. A busy CPU is only a machine at work, so it does not count (S8). */
const shortOfMemory = ({ memory, swap, pressure }) =>
  [memory, swap].some(({ value }) => toneFor(value) === "high") || toneFor(pressure.value, PRESSURE_LIMITS) === "high";

const attention = (row) => !row.gone && (["warn", "fail"].includes(row.tone) || shortOfMemory(row));

function clusterRow(record, entry, metrics, now) {
  const gone = GONE.includes(record.status);
  const nodes = `${record.node_count} ${record.node_count === 1 ? "node" : "nodes"}`;
  const { nodes_reporting: reporting, nodes_total: total } = entry || {};
  const some = reporting > 0 && reporting < total ? `, ${reporting} reporting` : "";
  return {
    id: record.id,
    slug: record.slug,
    kind: "cluster",
    record,
    gone,
    name: record.slug,
    sub: `Cluster, ${nodes}${some}`,
    ...clusterState(record),
    ...machineUsage(entry, metrics.data, metrics.loading),
    repository: record.repository,
    branch: record.branch,
    address: record.hostname ? { text: record.hostname, href: record.cluster_url } : "",
    ...(gone ? timeLeft(null, now, "") : timeLeft(record.expires_at, now)),
  };
}

function instanceRow(record, entry, metrics, now) {
  const gone = record.status === "destroyed";
  const { tone, label } = stateOf("instance", record.status);
  const memory = `${record.memory_mb / 1024} GB`;
  const hard = timeLeft(gone ? null : record.hard_expires_at, now, "");
  return {
    id: record.id,
    slug: record.slug,
    kind: "instance",
    record,
    gone,
    name: record.slug,
    sub: `Instance, ${memory}`,
    tone,
    state: label,
    ...machineUsage(entry, metrics.data, metrics.loading),
    size: `${record.vcpu} vCPU, ${memory}`,
    price: perHour(record.hourly_price),
    address: record.address || "",
    ...timeLeft(gone ? null : record.expires_at, now, ""),
    hard: hard.left,
    hardMinutes: hard.leftMinutes,
  };
}

/** Clusters first, then instances, each in the order of the API. `metrics` is what `useMetrics` returns. */
export function fleetRows({ clusters = [], instances = [], metrics, now }) {
  const entries = (list) => new Map((list || []).map((entry) => [entry.id, entry]));
  const ofClusters = entries(metrics.data?.clusters);
  const ofInstances = entries(metrics.data?.instances);
  return [
    ...clusters.map((record) => clusterRow(record, ofClusters.get(record.id), metrics, now)),
    ...instances.map((record) => instanceRow(record, ofInstances.get(record.id), metrics, now)),
  ].map((row, _, rows) => {
    const slugShared = rows.some((other) => other !== row && !other.gone && other.kind === row.kind && other.slug === row.slug);
    return { ...row, attention: attention(row), slugShared };
  });
}

/** The clusters in `all` (the answer with destroyed ones) that `live` does not have. */
export function goneClusters(all = [], live = []) {
  const ids = new Set(live.map(({ id }) => id));
  return all.filter((row) => GONE.includes(row.status) && !ids.has(row.id));
}

/** The row an id or a slug in the URL means. A slug can be used again, so one that is not gone comes first. */
export function findRow(rows, kind, idOrSlug) {
  const named = rows.filter((row) => row.kind === kind && (row.id === idOrSlug || row.slug === idOrSlug));
  return named.find((row) => row.id === idOrSlug) || named.find((row) => !row.gone) || named[0];
}

/** What to put in the URL: the name people know, or the id where the name may mean another cluster. */
export const urlId = (row) => (row.slugShared || (row.kind === "cluster" && row.gone) ? row.id : row.slug);

/** What to say under the list about figures that are missing or old. */
export function metricsNotes({ data, error, lastOkAt, intervalSeconds }, now) {
  if (!data) return error ? [`No usage figures: ${sentence(error)}`] : [];
  const notes = [];
  if (error || isStale(lastOkAt, now, intervalSeconds)) {
    const minutes = Math.floor((now - lastOkAt) / MINUTE);
    const old = `The usage figures are ${minutes < 1 ? "less than a minute" : formatLeft(minutes)} old`;
    notes.push(error ? `${old}: ${sentence(error)}` : `${old}.`);
  }
  if (data.collecting === false) notes.push("No usage figures are being collected. Collection is off, or Seedpod has just started.");
  return notes;
}
