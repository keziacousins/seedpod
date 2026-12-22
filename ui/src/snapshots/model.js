/** What the Snapshots page shows, made from what the API sends. No requests and no clock in here (but `now`). */
import { stateOf } from "../kit/state.js";
import { formatAgo, formatWhen, sentence } from "../lib/format.js";
import { formatBytes } from "../lib/metrics.js";
import { parseUTC } from "../lib/time-utils.js";

/** The statuses the server leaves out of its list of clusters: they cannot take or give a snapshot. */
const GONE = ["destroyed", "zombie", "unmanaged"];

/**
 * The types `SnapshotService` has a restore command for. For another, the profile of the target cluster must have a
 * `restore_command`. The API does not say whether it has, so the server refuses when it does not (DR-0066).
 */
const RESTORABLE = ["postgres", "mysql"];

export const byId = (clusters = []) => new Map(clusters.map((cluster) => [cluster.id, cluster]));

/** What became of the cluster a snapshot came from: "" while it is in use, or when that cannot be told. */
export function sourceNote(cluster) {
  return cluster && GONE.includes(cluster.status) ? stateOf("cluster", cluster.status).label : "";
}

export function snapshotRows(snapshots = [], clusters = new Map(), now) {
  return snapshots.map((record) => {
    const note = sourceNote(clusters.get(record.source_cluster_id));
    return {
      id: record.id,
      record,
      name: record.name,
      // The server lists only finished snapshots.
      ...{ tone: "ok", state: "Ready" },
      sub: record.description || (record.is_auto ? "Automatic" : ""),
      cluster: record.source_cluster_slug,
      clusterNote: note ? { text: note } : undefined,
      branch: record.branch,
      profile: record.deployment_profile,
      size: formatBytes(record.total_size_bytes),
      sizeBytes: record.total_size_bytes,
      by: record.created_by,
      created: formatAgo(record.created_at, now),
      createdAt: parseUTC(record.created_at)?.getTime() ?? null,
    };
  });
}

export const createdText = (iso, now) => `${formatAgo(iso, now)} (${formatWhen(iso)})`;

export const databaseRows = (services = []) =>
  services.map((service) => ({
    id: service.service_name,
    name: service.service_name,
    database: service.database,
    type: service.persistence_type,
    size: formatBytes(service.size_bytes),
    sizeBytes: service.size_bytes,
  }));

/** The options of a choice of cluster. Only an active one can be chosen; the others say their state (F5). */
export function clusterOptions(clusters = []) {
  const options = clusters
    .filter((cluster) => !GONE.includes(cluster.status))
    .map((cluster) => ({
      value: cluster.id,
      label: `${cluster.slug} (${[cluster.environment, cluster.branch].filter(Boolean).join(", ")})`,
      disabledReason: cluster.status === "active" ? undefined : stateOf("cluster", cluster.status).label,
    }))
    .sort((a, b) => Boolean(a.disabledReason) - Boolean(b.disabledReason) || a.label.localeCompare(b.label));
  return [{ value: "", label: "Choose a cluster" }, ...options];
}

export const restorable = (service) => RESTORABLE.includes(service.persistence_type);

/** The databases that are chosen when a restore form opens: those that need nothing from the profile. */
export const defaultServices = (services = []) => services.filter(restorable).map((service) => service.service_name);

export const serviceOptions = (services = []) =>
  services.map((service) => ({
    value: service.service_name,
    label: service.service_name,
    detail: [service.database, !restorable(service) && "Needs a restore command in the profile"].filter(Boolean).join(". ") || undefined,
    aside: formatBytes(service.size_bytes),
  }));

/** `services` is null for all of them. It is never an empty list, which the server also reads as all. */
export function restoreBody(snapshot, clusterId, chosen) {
  return { cluster_id: clusterId, services: chosen.length === snapshot.services.length ? null : chosen };
}

/** What the person should know about this pair of source and target, or "". */
export function targetWarning(source, target) {
  if (!target) return "";
  if (target.environment === "production") return `${target.slug} is a production cluster.`;
  if (source && source.environment !== target.environment) {
    return `This copies data from the ${source.environment} environment into ${target.environment}.`;
  }
  return "";
}

const list = (names) => names.join(", ");

/** The answer of a restore that did not work, in words. It arrives with status 200. */
export function failedText({ services_restored: restored = [], services_failed: failed = [], error }, chosen) {
  const left = chosen.filter((name) => !restored.includes(name));
  const parts = [error ? sentence(error) : "The restore failed."];
  if (!error && failed.length) parts.push(`No running pod or no stored file was found for ${list(failed)}.`);
  if (restored.length) parts.push(`Restored: ${list(restored)}.`);
  if (left.length) parts.push(`Not restored: ${list(left)}.`);
  if (error) parts.push("If a database had started, it may be half restored.");
  return parts.join(" ");
}

/** A failure after which the server cannot say what happened to the data: no answer, or 500 and up. */
export function refusedText(failure, cluster) {
  if (failure.status && failure.status < 500) return failure.message;
  return `${sentence(failure.message)} Seedpod cannot tell whether the restore worked, so check the data in ${cluster}. The cluster's history may say more.`;
}

export function deleteText(snapshot, source) {
  const only = sourceNote(source)
    ? ` ${snapshot.source_cluster_slug} is ${sourceNote(source).toLowerCase()}, so this may be the only copy of its data.`
    : "";
  return `This deletes the snapshot and its stored database copies, and you cannot undo it.${only} You cannot delete it while a restore or a deployment uses it. If you redeploy a deployment that restored it, that fails.`;
}
