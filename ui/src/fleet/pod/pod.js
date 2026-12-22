/** What the pod panel shows, made from the pod the API sends. No requests and no clock in here. */
import { stateOf } from "../../kit/state.js";
import { describeEnvVar } from "../../lib/env-var.js";

// Waiting for these is how every container starts.
const STARTING = ["ContainerCreating", "PodInitializing"];

/** Init containers first, in the order they run, then the rest. */
export const containersOf = (pod) => [
  ...(pod?.initContainers || []).map((container) => ({ ...container, init: true })),
  ...(pod?.containers || []).map((container) => ({ ...container, init: false })),
];

/** `{tone, text, since?, exit?}` of one container. `since` is when it started. */
export function containerStatus({ state = {}, ready, init }) {
  if (state.running) {
    const since = state.running.startedAt;
    if (init) return { tone: "busy", text: "Running", since };
    return ready ? { tone: "ok", text: "Running", since } : { tone: "warn", text: "Running, not ready", since };
  }
  if (state.waiting) {
    const reason = state.waiting.reason || "Waiting";
    if (STARTING.includes(reason)) return { tone: "busy", text: reason };
    return { tone: stateOf("pod", reason).tone === "fail" ? "fail" : "warn", text: reason };
  }
  if (state.terminated) {
    const { reason, exitCode } = state.terminated;
    if (exitCode === 0) return { tone: "ok", text: reason || "Completed", exit: exitCode };
    return { tone: "fail", text: reason || "Terminated", exit: exitCode };
  }
  return { tone: "idle", text: "Not started" };
}

/** The containers that wait for something or ended badly. */
const failed = (container) => {
  const { waiting, terminated } = container.state || {};
  if (waiting) return !STARTING.includes(waiting.reason);
  return Boolean(terminated) && terminated.exitCode !== 0;
};

/**
 * What to say at the top of the overview (S6): `{key, tone, title, text, logs}`. `logs` is `{container, previous}` for
 * the log that explains it, or null when there is no log: then the events do.
 */
export function failures(pod) {
  const found = containersOf(pod)
    .filter(failed)
    .map((container) => {
      const { waiting, terminated } = container.state;
      const { tone, text } = containerStatus(container);
      const restarts = container.restarts || 0;
      // A container that waits to start again has nothing to show yet: the run before has the reason.
      const logs = terminated
        ? { container: container.name, previous: false }
        : restarts > 0
          ? { container: container.name, previous: true }
          : null;
      const facts = [
        terminated && `Exit code ${terminated.exitCode}.`,
        restarts > 0 && `${restarts} ${restarts === 1 ? "restart" : "restarts"}.`,
        (waiting || terminated).message,
      ];
      const what = container.init ? "Init container" : "Container";
      return { key: container.name, tone, title: `${what} ${container.name}: ${text}`, text: facts.filter(Boolean).join(" "), logs };
    });
  const unscheduled = pod?.conditions?.find(({ type, status }) => type === "PodScheduled" && status === "False");
  if (unscheduled) {
    const text = [unscheduled.reason, unscheduled.message].filter(Boolean).join(". ");
    found.unshift({ key: "schedule", tone: "warn", title: "This pod cannot be placed on a node", text, logs: null });
  }
  return found;
}

/** The mark and the word in the panel header. The API's `status` is only the phase, so the containers have a say. */
export function podState(pod) {
  if (!pod) return {};
  const bad = containersOf(pod).find(failed);
  if (bad) {
    const { tone, text } = containerStatus(bad);
    return { tone, state: text };
  }
  if (pod.status === "Running" && pod.containers?.some(({ ready }) => !ready)) return { tone: "warn", state: "Not ready" };
  const { tone, label } = stateOf("pod", pod.status);
  return { tone, state: label };
}

/** `ghcr.io/exampleco/api:2.14.0` -> `["api:2.14.0", "ghcr.io/exampleco"]`. */
export function splitImage(image = "") {
  const at = image.lastIndexOf("/");
  return at < 0 ? [image, ""] : [image.slice(at + 1), image.slice(0, at)];
}

export const portsText = (ports = []) =>
  ports.map(({ containerPort, protocol }) => (protocol ? `${containerPort}/${protocol}` : String(containerPort))).join(", ");

const SOURCES = { literal: "Literal", empty: "Literal", secret: "Secret", configmap: "Config map", field: "Field", resource: "Resource" };

/** One row for each variable of a container. A reference shows what it names, never a value the API did not send. */
export function envRows(container) {
  return (container?.env || []).map((variable, index) => {
    const { source, text } = describeEnvVar(variable);
    const from = variable.valueFrom;
    const ref = from?.secretKeyRef || from?.configMapKeyRef;
    const value = ref
      ? `${ref.name} / ${ref.key}`
      : from?.fieldRef?.fieldPath || from?.resourceFieldRef?.resource || text;
    return { id: `${index}`, name: variable.name, kind: source, source: SOURCES[source], value };
  });
}

const VOLUMES = {
  secret: ["Secret", (v) => v.secretName],
  configMap: ["Config map", (v) => v.name],
  persistentVolumeClaim: ["Volume claim", (v) => v.claimName],
  emptyDir: ["Empty directory", (v) => v.medium],
  hostPath: ["Host path", (v) => v.path],
  projected: ["Projected", (v) => (v.sources || []).flatMap((source) => Object.keys(source)).join(", ")],
  downwardAPI: ["Downward API", () => ""],
};

/** The volumes of the pod spec: each is a name and one key that says what kind it is. */
export const volumeRows = (volumes = []) =>
  volumes.map((volume) => {
    const kind = Object.keys(volume).find((key) => key !== "name") || "";
    const [type, source] = VOLUMES[kind] || [kind, () => ""];
    return { id: volume.name, name: volume.name, type, source: source(volume[kind] || {}) || "" };
  });

export const podEvents = (events = [], name) =>
  events.filter((event) => event.involved_object_kind === "Pod" && event.involved_object_name === name);

/** A pod that a newer one has replaced. Other 404s are about the cluster, and keep the API's text. */
export const isGone = (error) => error?.status === 404 && /^pod /.test(error.message);

export const TAILS = [50, 100, 250, 500, 1000];
export const DEFAULT_TAIL = 100;

/** The request for a log. */
export function logsPath(base, { container, previous, tail }) {
  const query = new URLSearchParams({ tail_lines: tail || DEFAULT_TAIL, container });
  if (previous) query.set("previous", "true");
  return `${base}/logs?${query}`;
}

/** The request that follows a log (DR-0074). */
export function followPath(base, { container, tail }) {
  const query = new URLSearchParams({ tail_lines: tail || DEFAULT_TAIL, container });
  return `${base}/logs/follow?${query}`;
}
