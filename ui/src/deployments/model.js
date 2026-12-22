/** What the Deployments page shows and says, made from what the API sends. No requests and no clock in here. */
import { stateOf } from "../kit/state.js";
import { formatWhen } from "../lib/format.js";
import { parseUTC } from "../lib/time-utils.js";

/** The statuses `GET /api/deployments` leaves out unless it is asked for `show_history`. */
const HISTORY = ["superseded", "destroyed"];
const FAILED = ["failed", "rejected"];

export const isCurrent = (record) => !HISTORY.includes(record.status);
export const isFailed = (record) => FAILED.includes(record.status);

/** The first eight characters of an ID, which is how people name a deployment or a run. */
export const shortId = (id) => String(id).replace(/-/g, "").slice(0, 8);

/** `clusters` is a Map of ID to record. A cluster that is not in it shows as its ID. */
export const clusterName = (clusters, id) => clusters.get(id)?.slug || shortId(id);

/** The rows of the list, newest first, as the API sends them. */
export function deploymentRows(records = [], clusters = new Map()) {
  return records.map((record) => {
    const { tone, label } = stateOf("deployment", record.status);
    return {
      id: record.deployment_id,
      record,
      name: shortId(record.deployment_id),
      sub: record.manifest_version,
      tone,
      state: label,
      cluster: clusterName(clusters, record.cluster_id),
      clusterKnown: clusters.has(record.cluster_id),
      environment: record.environment,
      by: record.deployed_by,
      deployed: formatWhen(record.deployed_at),
      deployedAt: parseUTC(record.deployed_at)?.getTime() ?? null,
    };
  });
}

/**
 * Which buttons a deployment has. `cluster` is its record, null when it cannot be read (the key may not, or the request
 * failed), and undefined while it is being read or when there is none.
 *
 * - Cancel: the server takes it only for `pending` and `deploying`.
 * - Retrigger and Redeploy need the stored manifests (`spec_ref`). A rejected deployment has none.
 * - Redeploy needs an active cluster. The server does not check this: the new deployment would wait for ever.
 */
export function actionsFor(deployment, cluster) {
  return {
    cancel: ["pending", "deploying"].includes(deployment.status),
    retrigger: Boolean(deployment.spec_ref),
    redeploy: Boolean(deployment.spec_ref) && (cluster === null || cluster?.status === "active"),
  };
}

/** The deployments of this cluster that are being deployed now. */
export const busyOn = (siblings = []) => siblings.filter((row) => row.status === "deploying").map((row) => row.deployment_id);

const names = (ids) => `${ids.length > 1 ? "Deployments" : "Deployment"} ${ids.map(shortId).join(", ")}`;

/** Why Retrigger and Redeploy would do nothing now, or "". */
export function busyText(ids) {
  if (!ids.length) return "";
  return `${names(ids)} ${ids.length > 1 ? "are" : "is"} being deployed on this cluster. Seedpod would not start a second one, and it would stay at Deploying. Wait until it is finished, or cancel it.`;
}

const fromPreset = (repository) => String(repository || "").startsWith("preset:");

export function retriggerText(audit, busy) {
  if (busy.length) return busyText(busy);
  const source = audit ? `branch ${audit.triggering_branch} of ${audit.triggering_repo}` : "the same repository and branch";
  const parts = [
    `Seedpod runs the deployment rules again for ${source}, and finds the images anew.`,
    "The rules choose the profile and the environment, so these can differ. A tag is not sent.",
    "The new deployment goes to the active cluster for this branch and environment. If there is none, Seedpod creates a cluster, which can cost money.",
    "It replaces what runs there. You cannot undo this.",
  ];
  if (fromPreset(audit?.triggering_repo)) {
    parts.push("This one came from a preset, and the preset is not used again. The rules may match nothing, and then nothing starts.");
  }
  return parts.join(" ");
}

export function redeployText(cluster, name, busy) {
  if (busy.length) return busyText(busy);
  const parts = [
    `Seedpod deploys the same manifests, images and secrets again, to cluster ${name}. Later changes, also to secrets, are not used.`,
    "It replaces what runs there, and jobs run again. If this deployment restored a snapshot, the restore runs again and overwrites the data.",
    "You cannot undo this. The time limit of the cluster does not change.",
  ];
  if (cluster === null) {
    parts.push("The state of the cluster cannot be read. If it is not active, the new deployment never runs.");
  }
  return parts.join(" ");
}

/** `busy` here is the other deployments, without this one. */
export function cancelText(deployment, name, busy) {
  if (!["pending", "deploying"].includes(deployment.status)) return "This deployment is not in progress any more.";
  if (deployment.status === "pending") {
    return `Seedpod will not deploy this. Cluster ${name} is not stopped or destroyed: if it is being created, that goes on, and it can cost money until it is destroyed. You cannot undo this.`;
  }
  const parts = [
    `Seedpod stops the work on cluster ${name}, then rolls back every Deployment in its default namespace to the revision before. That includes those this deployment did not change.`,
    "Other changes, such as to ConfigMaps or restored data, stay. The cluster is not destroyed. You cannot undo this.",
  ];
  if (busy.length) parts.push(`${names(busy)} is also being deployed here. Cancel can stop that one instead.`);
  return parts.join(" ");
}

/** What `updated_at` is the time of. It is the last change of status, so it is not always the end of the rollout. */
const CHANGED = {
  deploying: "Rollout started",
  active: "Became active",
  failed: "Failed",
  rejected: "Rejected",
  cancelled: "Cancelled",
  superseded: "Replaced",
  destroyed: "Destroyed",
};
export const changedLabel = (status) => CHANGED[status];

export const failureTitle = (status) =>
  status === "rejected" ? "The deployment was not started" : "The deployment failed";

/** The runs of one deployment: `{deploy, rollback}`, each the newest or undefined. The API sends newest first. */
export function runsOf(workflows = [], deploymentId) {
  const own = workflows.filter((run) => run.deployment_id === deploymentId);
  return {
    deploy: own.find((run) => run.workflow !== "deploy-rollback"),
    rollback: own.find((run) => run.workflow === "deploy-rollback"),
  };
}

/** A run as one fact: "Failed at ready, run 1a2b3c4d". */
export function runText(run) {
  const { label } = stateOf("workflow", run.status);
  return `${label}${run.failed_step ? ` at ${run.failed_step}` : ""}, run ${shortId(run.id)}`;
}

/** A run is admitted a moment after the deployment starts. After this long without one, there will be none. */
const RUN_DUE_MS = 60000;

/** A banner for a deployment that will never finish by itself, or null. */
export function stuckNote(deployment, { cluster, runs, now }) {
  if (deployment.status === "pending" && cluster && !["new", "provisioning", "active"].includes(cluster.status)) {
    return {
      title: "This deployment cannot run now",
      text: `The cluster is ${stateOf("cluster", cluster.status).label.toLowerCase()}.`,
    };
  }
  const since = parseUTC(deployment.updated_at)?.getTime();
  if (deployment.status === "deploying" && runs && !runs.deploy && now - since > RUN_DUE_MS) {
    return {
      title: "No workflow run for this deployment",
      text: "It may never finish. Seedpod starts none while another run is in progress on the cluster.",
    };
  }
  return null;
}

/** The facts of the overview. `links` are `{cluster, profile, strategy, deployment}` hrefs; a missing one is plain text. */
export function factsOf(deployment, { name, links, runs }) {
  const audit = deployment.audit_history?.[0];
  const preset = fromPreset(audit?.triggering_repo);
  const profile = deployment.manifest_version;
  const strategy = audit?.resolution_strategy;
  const changed = changedLabel(deployment.status);
  const run = (label, value) =>
    value && { label, value: runText(value), tone: value.status === "failed" ? "fail" : undefined };
  return [
    { label: "Cluster", value: name, href: links.cluster },
    { label: "Environment", value: deployment.environment },
    run("Workflow run", runs?.deploy),
    run("Rollback", runs?.rollback),
    preset && { label: "Preset", value: audit.triggering_repo.slice("preset:".length) },
    !preset && { label: "Repository", value: audit?.triggering_repo },
    { label: "Branch", value: audit?.triggering_branch },
    !preset && { label: "Commit", value: audit?.commit_sha?.slice(0, 7), mono: true, copy: audit?.commit_sha || false },
    { label: "Profile", value: profile, href: profile ? links.profile(profile) : undefined },
    { label: "Strategy", value: strategy, href: strategy ? links.strategy(strategy) : undefined },
    { label: "Deployed by", value: deployment.deployed_by },
    { label: "Deployed", value: formatWhen(deployment.deployed_at) },
    changed && { label: changed, value: formatWhen(deployment.updated_at) },
    deployment.superseded_by && {
      label: "Replaced by",
      value: shortId(deployment.superseded_by),
      href: links.deployment(deployment.superseded_by),
    },
    { label: "Spec ref", value: deployment.spec_ref, mono: true },
    { label: "ID", value: deployment.deployment_id, mono: true, copy: true },
  ].filter(Boolean);
}

export const imageRows = (images = {}) =>
  Object.entries(images).map(([service, image]) => ({ id: service, name: service, image }));

export function auditRows(audits = []) {
  return audits.map((audit) => ({
    id: String(audit.id),
    name: audit.triggering_repo,
    branch: audit.triggering_branch,
    commit: audit.commit_sha?.slice(0, 7),
    profile: audit.deployment_profile_name,
    strategy: audit.resolution_strategy,
    created: formatWhen(audit.created_at),
    createdAt: parseUTC(audit.created_at)?.getTime() ?? null,
  }));
}
