/**
 * The mark and the words for a status the API sends. The statuses are those of `seedpod/core/records.py`, of the
 * `workflow_runs` table, and of kubectl for pods.
 */

const MACHINE = {
  new: "busy",
  provisioning: "busy",
  active: "ok",
  "destroy-scheduled": "warn",
  destroying: "busy",
  destroyed: "idle",
  "destroy-failed": "fail",
  failed: "fail",
  zombie: "warn", // the record says destroyed, the provider says running: it still costs money
  unmanaged: "idle",
};

const TONES = {
  cluster: MACHINE,
  instance: MACHINE,
  deployment: {
    new: "busy",
    pending: "busy",
    deploying: "busy",
    active: "ok",
    failed: "fail",
    cancelled: "idle", // somebody chose this
    superseded: "idle",
    rejected: "fail",
    destroyed: "idle",
  },
  workflow: {
    pending: "busy",
    running: "busy",
    blocked: "warn",
    compensating: "warn",
    succeeded: "ok",
    failed: "fail",
    cancelled: "idle",
    unknown: "warn", // only in the restore history: the cluster was lost during the restore
  },
  // A snapshot has no status in the API: one in the list is ready. The others are for the run that makes it.
  snapshot: { ready: "ok", "in-progress": "busy", failed: "fail" },
};

const POD = [
  [/^(Running|Succeeded|Completed)$/, "ok"],
  [/^(Pending|ContainerCreating|PodInitializing|Terminating)$|^Init:\d+\/\d+$/, "busy"],
  [/BackOff$|^ErrImage|^Unknown$/, "warn"],
  [/^(Failed|Evicted|OOMKilled)$|Error/, "fail"],
];

function podTone(status) {
  const match = POD.find(([pattern]) => pattern.test(status));
  return match ? match[1] : "idle";
}

/**
 * `kind` is cluster, instance, deployment, workflow, snapshot or pod. A pod keeps Kubernetes' own word. A status that
 * is not known is "idle" and is shown as it came.
 */
export function stateOf(kind, status) {
  if (!status) return { tone: "idle", label: "Unknown" };
  if (kind === "pod") return { tone: podTone(status), label: status };
  const key = status.toLowerCase().replace(/_/g, "-");
  const tone = Object.hasOwn(TONES[kind] || {}, key) ? TONES[kind][key] : null;
  if (!tone) return { tone: "idle", label: status };
  const words = key.replace(/-/g, " ");
  return { tone, label: words[0].toUpperCase() + words.slice(1) };
}
