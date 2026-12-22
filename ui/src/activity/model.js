/** An event of the server as a row. Nothing in here touches the browser. Payloads are those `seedpod/` sends. */
import { stateOf } from "../kit/state.js";
import { instanceUrl, clusterUrl } from "../fleet/routes.js";
import { deploymentUrl } from "../deployments/routes.js";
import { snapshotUrl } from "../snapshots/routes.js";
import { formatDateTime, formatTime } from "../lib/time-utils.js";

/** These come many at a time while a workflow runs, so the first group leaves them out. A failure stays. */
const NOISY = ["workflow_progress", "job_started", "job_completed"];
const RUNS = ["workflow_progress", "job_started", "job_completed", "job_failed", "run_conflict"];

const NONE_YET = "No events yet. They show here as they happen.";

export const GROUPS = [
  { id: "main", label: "Main", test: (row) => !NOISY.includes(row.type), empty: NONE_YET },
  { id: "all", label: "All", test: () => true, empty: NONE_YET },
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

/** The messages that are only a code. */
const PHASES = {
  "resource-allocated": "resource IDs recorded",
  resource_allocated: "resource IDs recorded",
  "size-substituted": "another size was used",
  "kind.creating": "creating the kind cluster",
  "k3s.installing": "installing k3s",
  "k3s.traefik_config": "configuring Traefik",
  "instance.booting": "booting",
};

const listed = (label, items) => items?.length && `${label} ${[].concat(items).join(", ")}`;
const size = (name, price) => (typeof price === "number" ? `${name} ($${price}/h)` : name);

/**
 * One line from the fields of a step's progress: "deploy.await_wave: poll" of step "wave[0].ready" reads
 * "wave[0].ready: poll, 1 of 2 ready". Left out: `record_id`, `existed` (the message says it), `cluster_name` (the
 * target), `snapshot_id` (a link in the target), and `zone` where the full name is there.
 */
function progress(data) {
  const { workflow, step_path: step, message, attempt, deployments, jobs } = data;
  const text = PHASES[message] || String(message || "").replace(/^[a-z0-9_]+(\.[a-z0-9_]+)+: /, "");
  const states = Object.values({ ...deployments, ...jobs });
  const done = states.filter((state) => state === "ready" || state === "complete").length;
  const name = data.fqdn || data.hostname;
  const parts = [
    [step, text].filter(Boolean).join(": "),
    states.length && `${done} of ${states.length} ready`,
    data.preferred_size && `wanted ${size(data.preferred_size, data.preferred_price_hourly)}, used ${size(data.size_used, data.price_hourly)}`,
    data.resource_ids && Object.entries(data.resource_ids).map(([key, id]) => `${key} ${id}`).join(", "),
    name || (data.zone && `zone ${data.zone}`),
    data.address && `address ${data.address}`,
    listed("still present:", data.stuck_resources),
    data.detail,
    listed("restored", data.services_restored),
    listed("failed:", data.services_failed),
    data.error,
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
      return { name: "Workflow failed or cancelled", detail: data.workflow, tone: "fail" };
    case "run_conflict":
      return { name: "Workflow was not started", detail: `${data.workflow}: another run was still active`, tone: "warn" };
    case "snapshot_restore_completed": {
      if (data.status !== "completed") return { name: "Snapshot restore failed", detail: data.error || "No reason was sent", tone: "fail" };
      const services = data.services_restored || [];
      return { name: "Snapshot restored", detail: services.length ? `Restored ${services.join(", ")}` : "No service was restored", tone: "ok" };
    }
    case "reconciliation_skipped":
      return { name: "Cluster was not checked", detail: `${data.provider} could not be checked: ${data.reason}`, tone: "warn" };
    case "server_shutdown":
      return { name: "Server is shutting down", detail: "The page connects again by itself", tone: "warn" };
    case "reconnected":
      return { name: "Connected again", detail: "Events sent in the meantime are not here", tone: "warn" };
    default:
      return { name: type, detail: data.message || "", tone: "idle" };
  }
}

/** What the event is about: `[{kind, id, text, href, before}]`, the first one being where a click on the row goes. */
function targets(data, names) {
  const list = [];
  const add = (kind, id, href, before) => {
    if (id) list.push({ kind, id, text: names[kind]?.get(id) || short(id), href: href(id), before });
  };
  add("deployments", data.deployment_id, (id) => deploymentUrl(id), "");
  add("clusters", data.cluster_id, (id) => clusterUrl(id), list.length ? "on " : "");
  add("instances", data.instance_id, (id) => instanceUrl(id), list.length ? "on " : "");
  add("snapshots", data.snapshot_id, (id) => snapshotUrl(id), "snapshot ");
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

/** What an empty group says. A key without live updates gets no event at all. */
export const emptyText = (group, live) =>
  live === "denied" ? "This key may not get live updates." : GROUPS.find(({ id }) => id === group).empty;

const counted = (count) => `${count} ${count === 1 ? "event" : "events"}`;
const inWords = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The sentences under the list. `missing` are the lists of names that could not be read; `shown` are the rows. */
export function activityNotes({ live, paused, waiting, dropped, limit, missing = [], shown = [] }) {
  const notes = [];
  if (paused) notes.push(`Paused. ${counted(waiting)} waiting.`);
  if (live === "reconnecting") notes.push("Reconnecting. Events sent now will not show here.");
  if (dropped) notes.push(`Only the last ${limit} events are kept: ${counted(dropped)} older than these were dropped.`);
  // Only where an ID is on screen because of it.
  const unnamed = missing.filter((kind) => shown.some((row) => row.about.some((item) => item.kind === kind)));
  if (unnamed.length) notes.push(`The names of ${inWords(unnamed)} could not be read, so IDs are shown.`);
  if (live !== "denied") {
    notes.push("Live events of this tab only. A reload empties the list, and events sent while disconnected are missing.");
    // The server sends job_* and workflow_progress with no environment, so every key gets them.
    notes.push("A key for one environment also gets the workflow steps, starts and ends of the others.");
  }
  return notes;
}
