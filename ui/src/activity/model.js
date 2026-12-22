/** An event of the server as a row. Nothing in here touches the browser. Payloads are those `seedpod/` sends. */
import { stateOf } from "../kit/state.js";
import { instanceUrl, clusterUrl } from "../fleet/routes.js";
import { deploymentUrl } from "../deployments/routes.js";
import { snapshotUrl } from "../snapshots/routes.js";
import { formatDateTime, formatTime } from "../lib/time-utils.js";

/** These come many at a time while a workflow runs, so the first group leaves them out. A failure stays. */
const NOISY = ["workflow_progress", "job_started", "job_completed"];
const RUNS = ["workflow_progress", "job_started", "job_completed", "job_failed", "run_conflict"];

export const GROUPS = [
  { id: "main", label: "Main", test: (row) => !NOISY.includes(row.type), empty: "No events yet. They show here as they happen." },
  { id: "all", label: "All", test: () => true, empty: "No events yet. They show here as they happen." },
  { id: "clusters", label: "Clusters", test: (row) => ["cluster_state_changed", "reconciliation_skipped", "snapshot_restore_completed"].includes(row.type), empty: "No cluster event yet." },
  { id: "deployments", label: "Deployments", test: (row) => row.type === "deployment_status_changed", empty: "No deployment event yet." },
  { id: "instances", label: "Instances", test: (row) => row.type === "instance_state_changed", empty: "No instance event yet." },
  { id: "runs", label: "Workflow runs", test: (row) => RUNS.includes(row.type), empty: "No workflow event yet." },
  { id: "attention", label: "Needs attention", test: (row) => row.tone === "warn" || row.tone === "fail", empty: "No event needs attention." },
];

const SENTENCES = {
  provisioning: "is provisioning",
  active: "is active",
  pending: "is pending",
  deploying: "is deploying",
  "destroy-scheduled": "is to be destroyed",
  destroying: "is being destroyed",
  destroyed: "was destroyed",
  "destroy-failed": "could not be destroyed",
  failed: "failed",
  zombie: "is a zombie",
  unmanaged: "was found, unmanaged",
  superseded: "was superseded",
  cancelled: "was cancelled",
  rejected: "was rejected",
};

const words = (status) => String(status || "?").replace(/[-_]/g, " ");
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const short = (id) => String(id).slice(0, 8);

/** A change of status. An empty `old_status` is a birth; the same one twice is a change within the status. */
function change(noun, kind, data) {
  const { old_status: from, new_status: to } = data;
  const tone = stateOf(kind, to).tone;
  if (from === to) return { name: `${noun} was updated`, detail: `Still ${words(to)}`, tone };
  const detail = from === "" ? `New, now ${words(to)}` : `${capital(words(from))} to ${words(to)}`;
  return { name: `${noun} ${SENTENCES[to] || `is now ${words(to)}`}`, detail, tone };
}

/** "deploy.await_wave: poll" of step "wave[0].ready" reads "wave[0].ready: poll, 1 of 2 ready". */
function progress({ workflow, step_path: step, message, attempt, deployments, jobs, error }) {
  const text = String(message || "").replace(/^[a-z0-9_]+(\.[a-z0-9_]+)+: /, "");
  const states = Object.values({ ...deployments, ...jobs });
  const done = states.filter((state) => state === "ready" || state === "succeeded" || state === "complete").length;
  const parts = [
    [step, text].filter(Boolean).join(": "),
    states.length && `${done} of ${states.length} ready`,
    error,
    attempt > 1 && `attempt ${attempt}`,
  ];
  return [workflow, ...parts].filter(Boolean).join(", ");
}

function describe(type, data) {
  switch (type) {
    case "cluster_state_changed":
      return change("Cluster", "cluster", data);
    case "instance_state_changed":
      return change("Instance", "instance", data);
    case "deployment_status_changed":
      return change("Deployment", "deployment", data);
    case "workflow_progress":
      return { name: "Workflow step", detail: progress(data), tone: "busy" };
    case "job_started":
      return { name: "Workflow started", detail: data.workflow, tone: "busy" };
    case "job_completed":
      return { name: "Workflow succeeded", detail: data.workflow, tone: "ok" };
    case "job_failed": // the engine sends it for a cancelled run too, and no reason with it
      return { name: "Workflow failed or was cancelled", detail: data.workflow, tone: "fail" };
    case "run_conflict":
      return { name: "Workflow was not started", detail: `${data.workflow}: another run was still active`, tone: "warn" };
    case "snapshot_restore_completed": {
      if (data.status !== "completed") return { name: "Snapshot restore failed", detail: data.error || "No reason was sent", tone: "fail" };
      const services = data.services_restored || [];
      return { name: "Snapshot restored", detail: services.length ? `Restored ${services.join(", ")}` : "No service was restored", tone: "ok" };
    }
    case "reconciliation_skipped":
      return { name: "Cluster was not checked", detail: `${data.provider} did not answer: ${data.reason}`, tone: "warn" };
    case "server_shutdown":
      return { name: "Server is shutting down", detail: "The page connects again by itself", tone: "warn" };
    case "reconnected":
      return { name: "Connected again", detail: "Events sent in the meantime are not here", tone: "warn" };
    default:
      return { name: type, detail: data.message || "", tone: "idle" };
  }
}

/** What the event is about: `[{text, href, before}]`, the first one being where a click on the row goes. */
function targets(data, names) {
  const list = [];
  const add = (id, known, href, fallback, before) => {
    if (id) list.push({ id, text: known?.get(id) || `${fallback}${short(id)}`, href: href(id), before });
  };
  if (data.deployment_id) add(data.deployment_id, null, (id) => deploymentUrl(id), "", "");
  add(data.cluster_id, names.clusters, (id) => clusterUrl(id), "", list.length ? "on " : "");
  add(data.instance_id, names.instances, (id) => instanceUrl(id), "", list.length ? "on " : "");
  add(data.snapshot_id && !data.step_path ? data.snapshot_id : null, names.snapshots, (id) => snapshotUrl(id), "", "snapshot ");
  return list;
}

/** `names` is `{clusters, instances, snapshots}`, each a Map of id to name, or absent while not read. */
export function eventRow(event, names = {}) {
  const { name, detail, tone } = describe(event.type, event.data);
  const about = targets(event.data, names);
  const exact = formatDateTime(event.timestamp);
  return {
    id: event.id,
    type: event.type,
    name,
    sub: event.type,
    tone,
    state: tone === "fail" ? "Failed" : tone === "warn" ? "Needs attention" : tone === "busy" ? "In progress" : "",
    about,
    target: about.map((item) => `${item.before}${item.text} ${item.id}`).join(" "), // what the filter looks in
    targetName: about[0]?.text || "",
    detail: detail || "",
    time: formatTime(event.timestamp),
    at: event.id, // the order of arrival, which holds past midnight too
    exact,
  };
}
