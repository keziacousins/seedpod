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

/** The statuses of a run that holds the one run slot of its cluster (`ACTIVE_RUN_STATUSES` in the server). */
const ACTIVE_RUNS = ["pending", "running", "blocked", "compensating"];

export const activeRun = (workflows = [], clusterId) =>
  workflows.find((run) => run.cluster_id === clusterId && ACTIVE_RUNS.includes(run.status));

/** Why a new deployment would not start while this run has the cluster. */
function blockText(run) {
  if (run.workflow === "deploy-rollback") return "A rollback is running on this cluster. Wait until it is finished.";
  if (run.workflow.startsWith("deploy")) {
    return `Deployment ${shortId(run.deployment_id)} is being deployed on this cluster. A second one would not start. Wait, or cancel it.`;
  }
  if (run.workflow.startsWith("provision")) return "The cluster is being created. Wait until that is finished.";
  if (run.workflow.startsWith("destroy")) return "The cluster is being destroyed.";
  return `The workflow ${run.workflow} is running on this cluster. Wait until it is finished.`;
}

/**
 * Whether Retrigger and Redeploy would do nothing now: `{block, warn}`, each a text or "". Only the runs can block.
 * `workflows` and `siblings` (the deployments of the cluster) are undefined while they are not read. Without the runs
 * the siblings give a warning, because one at Deploying may have no run.
 */
export function busyOn({ clusterId, workflows, siblings, siblingsFailed }) {
  if (workflows) {
    const run = activeRun(workflows, clusterId);
    return { block: run ? blockText(run) : "", warn: "" };
  }
  if (siblings) {
    const ids = siblings.filter((row) => row.status === "deploying").map((row) => shortId(row.deployment_id));
    const warn = ids.length
      ? `${ids.length > 1 ? "Deployments" : "Deployment"} ${ids.join(", ")} ${ids.length > 1 ? "are" : "is"} at Deploying on this cluster. A second one would not start while that runs.`
      : "";
    return { block: "", warn };
  }
  return { block: "", warn: siblingsFailed ? "Seedpod could not check whether another deployment is running here." : "" };
}

const fromPreset = (repository) => String(repository || "").startsWith("preset:");

export function retriggerText(audit, cluster, { block, warn }) {
  if (block) return block;
  const preset = fromPreset(audit?.triggering_repo);
  let source = audit ? `for branch ${audit.triggering_branch} of ${audit.triggering_repo}, with the same commit` : "for the same branch, with the same commit";
  if (preset) source = `for branch ${audit.triggering_branch}`;
  return [
    preset && "The preset is not used again. The rules may match nothing, and then nothing starts.",
    `Seedpod runs the deployment rules again ${source}.`,
    "The profile, environment and other images can differ.",
    "It deploys to the active cluster for that branch, or creates one, which can cost money.",
    ["new", "provisioning"].includes(cluster?.status) &&
      "The cluster of this deployment is still being created, so it is not used: unless another one is active for the branch, Seedpod creates another one.",
    "It replaces what runs there, and jobs run again. You cannot undo this.",
    warn,
  ]
    .filter(Boolean)
    .join(" ");
}

export function redeployText(cluster, name, { block, warn }) {
  if (block) return block;
  return [
    `Seedpod deploys the same manifests, images and secrets to cluster ${name} again, without later changes.`,
    "It replaces what runs there, and jobs run again. If this deployment restored a snapshot, that data is overwritten again.",
    "You cannot undo this.",
    cluster === null && "The state of the cluster cannot be read. If it is not active, the new deployment never runs.",
    warn,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * `run` is the run that has the cluster now, if the runs can be read and there is one. `stalled` says that this
 * deployment has no rollout to stop.
 */
export function cancelText(deployment, { cluster, name, run, stalled }) {
  if (!["pending", "deploying"].includes(deployment.status)) return "This deployment is not in progress any more.";
  if (deployment.status === "pending") {
    const stays =
      cluster?.status === "destroyed"
        ? `Cluster ${name} is destroyed already.`
        : `Cluster ${name} stays, and can cost money until it is destroyed.`;
    return `Seedpod will not deploy this. ${stays} You cannot undo this.`;
  }
  const back = "every Deployment in the default namespace by one revision, also those this deployment did not change.";
  const parts = [
    stalled
      ? `Seedpod rolls back, on cluster ${name}, ${back}`
      : `Seedpod stops the rollout on cluster ${name} and rolls back ${back}`,
    "ConfigMaps and restored data stay as they are. You cannot undo this.",
  ];
  const other = run?.deployment_id && run.deployment_id !== deployment.deployment_id && shortId(run.deployment_id);
  if (other && run.workflow === "deploy-rollback") {
    parts.push(`The rollback of deployment ${other} is running here. Cancel can stop that instead.`);
  } else if (other) {
    parts.push(`Deployment ${other} is being deployed here. Cancel can stop that one instead.`);
  }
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

/** A deployment with no stored manifests never started, also after its cluster is destroyed. */
export const failureTitle = (deployment) =>
  deployment.status === "rejected" || !deployment.spec_ref ? "The deployment was not started" : "The deployment failed";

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

/**
 * A banner for a deployment that will never finish by itself, or null. `runs` are its own runs and `busy` is the run
 * that has the cluster; `runs` is not set while the runs are not known.
 */
export function stuckNote(deployment, { cluster, runs, busy, now }) {
  if (deployment.status === "pending" && cluster && !["new", "provisioning", "active"].includes(cluster.status)) {
    return {
      title: "This deployment cannot run now",
      text: `The cluster is ${stateOf("cluster", cluster.status).label.toLowerCase()}.`,
    };
  }
  const since = parseUTC(deployment.updated_at)?.getTime();
  if (!runs || !(now - since > RUN_DUE_MS)) return null;
  // The server starts a pending deployment at once on an active cluster, so one that waits there stays.
  if (deployment.status === "pending" && cluster?.status === "active" && !busy) {
    return { title: "This deployment is not starting", text: "Cancel it, then redeploy it." };
  }
  if (deployment.status === "deploying" && !runs.deploy) {
    return {
      title: "No workflow run for this deployment",
      text: "It may never finish. Seedpod starts none while another run is in progress on the cluster. Redeploy it when no other run is in progress.",
    };
  }
  return null;
}

/**
 * The facts of the overview. `links` are `{cluster, profile, strategy, deployment, run}` hrefs; a missing one is plain text.
 * `runs` is null when the runs cannot be read, and undefined while they are read.
 */
export function factsOf(deployment, { name, links, runs }) {
  const audit = deployment.audit_history?.[0];
  const preset = fromPreset(audit?.triggering_repo);
  const profile = deployment.manifest_version;
  const strategy = audit?.resolution_strategy;
  const changed = changedLabel(deployment.status);
  const run = (label, value) =>
    value && { label, value: runText(value), href: links.run?.(value.id), tone: value.status === "failed" ? "fail" : undefined };
  return [
    { label: "Cluster", value: name, href: links.cluster },
    { label: "Environment", value: deployment.environment },
    runs === null ? { label: "Workflow run", value: "no data" } : run("Workflow run", runs?.deploy),
    run("Rollback", runs?.rollback),
    preset && { label: "Preset", value: audit.triggering_repo.slice("preset:".length) },
    !preset && { label: "Repository", value: audit?.triggering_repo },
    { label: "Branch", value: audit?.triggering_branch },
    !preset && { label: "Commit", value: audit?.commit_sha?.slice(0, 7), mono: true, copy: audit?.commit_sha || false },
    { label: "Profile", value: profile, href: profile ? links.profile(profile) : undefined },
    { label: "Strategy", value: strategy, href: strategy ? links.strategy(strategy) : undefined },
    { label: "Deployed by", value: deployment.deployed_by },
    { label: "Requested", value: formatWhen(deployment.deployed_at) },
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
