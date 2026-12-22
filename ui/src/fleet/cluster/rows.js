/** What the cluster panel shows, made from what the API sends. No requests and no clock in here. */
import { stateOf } from "../../kit/state.js";
import { formatBytes, formatMillicores, formatUsedOfTotal, num } from "../../lib/metrics.js";
import { parseUTC } from "../../lib/time-utils.js";
import { formatAgo, formatLeft, formatWhen, minutesLeft } from "../../lib/format.js";
import { splitPodName } from "../pod-name.js";

const when = (iso) => ({ when: formatWhen(iso), whenAt: parseUTC(iso)?.getTime() ?? null });

const DESTROYABLE = ["active", "failed", "destroy-failed"];
const EXTENDABLE = ["active", "provisioning"];
const REHABILITATABLE = ["destroyed", "destroy-failed", "zombie", "failed"];

/**
 * Which buttons the header has. A button is there when the old page allowed the action and the server does not always
 * refuse it: it takes no extension outside active and provisioning, none for production or a cluster with no end, and
 * no destroy of one that is still being made. It ignores a second destroy while one is scheduled.
 */
export function actionsFor({ status, expires_at, environment }) {
  return {
    snapshot: status === "active",
    extend: EXTENDABLE.includes(status) && Boolean(expires_at) && environment !== "production",
    destroy: DESTROYABLE.includes(status),
    rehabilitate: REHABILITATABLE.includes(status),
  };
}

export const EXTEND_HOURS = [1, 2, 8, 24, 72, 168];

/** What extending by `hours` does, in words. The server adds to the end, or to now if the end has passed. */
export function extendNote(expiresAt, hours, now) {
  const minutes = minutesLeft(expiresAt, now);
  if (minutes === null) return "";
  return `Time left goes from ${formatLeft(minutes)} to ${formatLeft(Math.max(minutes, 0) + hours * 60)}.`;
}

/** The query of `DELETE /api/clusters/{id}`. A cluster Seedpod did not make needs force. */
export function destroyQuery({ origin }, snapshot) {
  const query = new URLSearchParams();
  if (origin === "discovered") query.set("force", "true");
  if (snapshot) query.set("snapshot_before_destroy", "true");
  const text = query.toString();
  return text ? `?${text}` : "";
}

/**
 * The server destroys a managed production cluster only with force. The page does not send that by itself: it is a
 * guard, and no answer to a dialog.
 */
export const destroyBlocked = ({ origin, environment }) => origin !== "discovered" && environment === "production";

export function destroyText(cluster) {
  const { origin, node_count, slug } = cluster;
  if (destroyBlocked(cluster)) {
    return `This is a production cluster, and Seedpod destroys it only when it is forced. You cannot do that here. Use the command line: seedpodctl clusters destroy ${slug} --force`;
  }
  const nodes = node_count > 1 ? `its ${node_count} nodes` : node_count === 1 ? "its node" : "its machines";
  const lost = `This deletes the cluster, ${nodes} and all their data. You cannot undo it.`;
  return origin === "discovered" ? `Seedpod did not create this cluster, so it forces the destroy. ${lost}` : lost;
}

/**
 * The server gives a rehabilitated cluster at least one hour (DR-0065). The text says so when that moves the end, and
 * names Extend time only where the server allows it.
 */
export function rehabilitateText(cluster, now) {
  const checked =
    cluster.status === "failed"
      ? "Seedpod first checks that it can reach the cluster."
      : "Seedpod does not check that its machines still run, so make sure of that first.";
  const minutes = minutesLeft(cluster.expires_at, now);
  const text = `This marks the cluster as active again. ${checked}`;
  if (minutes === null || minutes >= 60) return text;
  const left = minutes <= 0 ? "Its time ran out" : "It has less than an hour left";
  const then = cluster.environment === "production" ? "Seedpod then destroys it." : "Extend it after that if you need longer.";
  return `${text} ${left}, so it gets 1 hour from now. ${then}`;
}

export function costText({ cost_per_hour, total_cost }) {
  const parts = [];
  if (num(cost_per_hour) !== null) parts.push(`$${cost_per_hour}/h`);
  if (num(total_cost) !== null) parts.push(`$${total_cost.toFixed(2)} so far`);
  return parts.join(", ");
}

/** The words under the four large figures. `entry` is the cluster's part of `/api/metrics`. */
export function usageDetails(entry) {
  const current = entry?.current;
  const { nodes_reporting: some, nodes_total: all } = entry || {};
  const nodes = !all ? "" : some < all ? `${some} of ${all} nodes report` : `Across ${all} ${all === 1 ? "node" : "nodes"}`;
  const used = (part, total) => (current?.[total] > 0 ? formatUsedOfTotal(current[part], current[total]) : "");
  return {
    cpu: nodes,
    memory: used("memory_used_bytes", "memory_total_bytes"),
    swap: used("swap_used_bytes", "swap_total_bytes"),
    pressure: "Time stalled on memory",
  };
}

const readyShort = (ready) => {
  const [some, all] = String(ready || "").split("/").map(Number);
  return all > 0 && some < all;
};

/**
 * `pods` is the answer of the API and `metrics` what `useMetrics` returns. A pod that runs without all its containers
 * ready gets the warning mark.
 */
export function podRows(pods = [], metrics = {}) {
  const figures = new Map((metrics.data?.clusters?.[0]?.pods || []).map((pod) => [`${pod.namespace}/${pod.name}`, pod.current]));
  return pods.map((pod) => {
    const id = `${pod.namespace}/${pod.name}`;
    const [name, end] = splitPodName(pod.name);
    const short = !["Succeeded", "Completed"].includes(pod.status) && readyShort(pod.ready);
    const state = stateOf("pod", pod.status);
    const tone = short && state.tone === "ok" ? "warn" : state.tone;
    const figure = (field, format) => {
      if (metrics.loading) return { pending: true };
      const value = num(figures.get(id)?.[field]);
      return { value, text: value === null ? undefined : format(value), max: "auto" };
    };
    return {
      id,
      namespace: pod.namespace,
      pod: pod.name,
      name,
      sub: /^\d+$/.test(end) ? `Replica ${end}` : end,
      tone,
      state: state.label,
      ready: pod.ready,
      readyTone: short ? "warn" : undefined,
      restarts: pod.restarts,
      cpu: figure("cpu_millicores", formatMillicores),
      memory: figure("memory_bytes", formatBytes),
      node: pod.node,
      image: pod.image?.split("/").pop(),
    };
  });
}

export const needsAttention = (row) => row.tone === "warn" || row.tone === "fail";

/** The deployment the old page called current: the newest that nothing replaced, while it is on its way or in use. */
export function currentDeployment(deployments = []) {
  const found = deployments.find((row) => !row.superseded_by) || deployments[0];
  return found && ["new", "pending", "deploying", "active"].includes(found.status) ? found : null;
}

/** Newest first, as the API sends them. */
export function deploymentRows(deployments = [], now) {
  const current = currentDeployment(deployments);
  return deployments.map((row) => {
    const { tone, label } = stateOf("deployment", row.status);
    return {
      id: row.deployment_id,
      name: row.deployment_id,
      sub: row === current ? "Current" : "",
      tone,
      state: label,
      profile: row.manifest_version,
      services: Object.keys(row.resolved_images || {}),
      by: row.deployed_by,
      deployed: row.deployed_at ? formatAgo(row.deployed_at, now) : "",
      deployedAt: parseUTC(row.deployed_at)?.getTime() ?? null,
    };
  });
}

export function eventRows(events = [], now) {
  return events.map((event, index) => ({
    id: `${event.namespace}/${event.name}/${index}`,
    name: event.reason,
    tone: event.type === "Warning" ? "warn" : "none",
    state: event.type,
    type: event.type,
    typeTone: event.type === "Warning" ? "warn" : undefined,
    object: `${event.involved_object_kind}/${event.involved_object_name}`,
    pod: event.involved_object_kind === "Pod" ? { namespace: event.namespace, name: event.involved_object_name } : null,
    message: event.message,
    count: event.count > 1 ? event.count : "",
    when: event.last_timestamp ? formatAgo(event.last_timestamp, now) : "",
    whenAt: parseUTC(event.last_timestamp)?.getTime() ?? null,
  }));
}

export function auditRows(audit = []) {
  return audit.map((row) => {
    const { tone, label } = stateOf("cluster", row.to_state);
    return {
      id: `change-${row.id}`,
      kind: "change",
      name: label,
      tone,
      state: label,
      from: row.from_state ? stateOf("cluster", row.from_state).label : "",
      actor: row.actor,
      reason: row.reason,
      ...when(row.timestamp),
    };
  });
}

export function restoreRows(restores = []) {
  return restores.map((row) => {
    const { tone, label } = stateOf("workflow", row.status);
    return {
      id: `restore-${row.id}`,
      kind: "restore",
      name: row.snapshot_name || (row.snapshot_id ? "Unnamed" : "No snapshot named"),
      sub: row.snapshot_id || "",
      snapshot: row.snapshot_id || "",
      tone,
      state: label,
      status: label,
      branch: row.snapshot_branch,
      services: `${row.services_completed || 0}/${row.services_total || 0}`,
      by: row.initiated_by,
      ...when(row.started_at),
    };
  });
}

/** A count for a tab. A list that came back full may have more. */
export const countOf = (list, limit) => (!list ? undefined : limit && list.length >= limit ? `${limit}+` : list.length);
