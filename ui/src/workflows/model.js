/** What the Workflows page says about runs, steps and timers. Pure: `now` is in ms. */
import { stateOf } from "../kit/state.js";
import { formatWhen, sentence } from "../lib/format.js";
import { formatDuration, parseUTC } from "../lib/time-utils.js";

/** The statuses of a run that is not finished (`ACTIVE_RUN_STATUSES` in the server). */
const ACTIVE = ["pending", "running", "blocked", "compensating"];
export const isActive = (run) => ACTIVE.includes(run?.status);

export const shortId = (id) => String(id || "").slice(0, 8);
export const runName = (run) => `${run.workflow}, run ${shortId(run.id)}`;

/** The error of a run or a step is `{kind, message}`. */
export const errorText = (error) => (typeof error === "string" ? error : error?.message || error?.kind || "");

/** A restore that lost the cluster is stored as failed, but nobody knows whether it worked. */
const unknownRestore = (run) => run.workflow === "snapshot-restore" && run.error?.kind === "unreachable";

export function runState(run) {
  if (unknownRestore(run)) return { tone: "warn", state: "Unknown" };
  const { tone, label } = stateOf("workflow", run.status);
  return { tone, state: label };
}

/** A sentence when something may be left behind, which may cost money, else "". */
export function leftBehind(run) {
  const check = "may still be there and cost money. Check at the provider.";
  if (run.undo_incomplete?.length) {
    return `The undo did not finish for ${run.undo_incomplete.join(", ")}. What was made there ${check}`;
  }
  // A provision that gives up on an unreachable provider fails without undoing anything, and does not set
  // `undo_incomplete`.
  if (run.status === "failed" && run.error?.kind === "unreachable" && run.workflow.startsWith("provision")) {
    return `Seedpod gave up without undoing anything. What this run made ${check}`;
  }
  if (run.status === "failed" && run.workflow.startsWith("destroy")) return `The destroy failed. The machine ${check}`;
  return "";
}

/** "0s" is no help for a step that took 0.4 s. */
export function took(item, now, counting) {
  const start = parseUTC(item.started_at);
  const end = parseUTC(item.finished_at);
  if (!start || (!end && !counting)) return { text: "", seconds: null };
  const seconds = Math.max(0, ((end ? end.getTime() : now) - start.getTime()) / 1000);
  return { text: seconds < 1 ? "Under 1s" : formatDuration(seconds), seconds };
}

const needsAttention = (run) =>
  run.status === "blocked" || run.status === "compensating" || Boolean(leftBehind(run)) || unknownRestore(run);

export const RUN_GROUPS = [
  { id: "all", label: "All", test: () => true, empty: "There are no workflow runs yet." },
  { id: "running", label: "Running", test: (row) => isActive(row.record), empty: "No run is in progress." },
  { id: "attention", label: "Needs attention", test: (row) => needsAttention(row.record), empty: "No run needs attention." },
  { id: "failed", label: "Failed", test: (row) => row.record.status === "failed", empty: "No run has failed." },
];

/**
 * The cluster or instance of a run or a timer, by name. `names` are `{cluster: Map, instance: Map}` of ID to record.
 * One that is not known shows the start of its ID.
 */
export function target(names, type, id) {
  const record = names[type]?.get(id);
  return { type, id, name: record?.slug || shortId(id), record, href: `/${type}s/${encodeURIComponent(id)}` };
}

export const targetOf = (names, run) =>
  run.instance_id ? target(names, "instance", run.instance_id) : target(names, "cluster", run.cluster_id);

export function runRows(runs = [], names, now) {
  return runs.map((run) => {
    const on = targetOf(names, run);
    const left = leftBehind(run);
    const length = took(run, now, isActive(run));
    const started = run.started_at || run.created_at;
    return {
      id: run.id,
      record: run,
      name: run.workflow,
      sub: `Run ${shortId(run.id)}`,
      ...runState(run),
      stateNote: left
        ? { text: run.undo_incomplete?.length ? "Undo incomplete" : "May have left things", detail: left }
        : undefined,
      on,
      target: [on.name, run.deployment_id && shortId(run.deployment_id)].filter(Boolean).join(" "),
      step: run.failed_step || errorText(run.error),
      took: length.text,
      tookSeconds: length.seconds,
      startedAt: parseUTC(started)?.getTime() ?? null,
    };
  });
}

// ---- steps ----

const STEP_STATES = {
  not_started: ["idle", "Not started"],
  running: ["busy", "Running"],
  gating: ["busy", "Waiting"],
  succeeded: ["ok", "Succeeded"],
  failed: ["fail", "Failed"],
  failed_continued: ["warn", "Failed, went on"],
  cancelled: ["idle", "Cancelled"],
};
const UNFINISHED = ["running", "gating"];
export const isCurrentStep = (step) => UNFINISHED.includes(step.status);
export const isFailedStep = (step) => step.status === "failed" || step.status === "failed_continued";

export function stepState(step, run) {
  // A run that ended on an error of Seedpod's own leaves its step as it was.
  if (isCurrentStep(step) && !isActive(run)) return { tone: "warn", state: "Did not finish" };
  const [tone, state] = STEP_STATES[step.status] || ["idle", step.status];
  return { tone, state };
}

/** "wave" of "wave[*].apply". */
export const loopOf = (path) => path.split("[")[0];
export const repeatsText = (step) => `Repeats for each ${loopOf(step.path)}. The number is not known yet.`;

/** The Undo column. A step that has no undo has nothing to say there. */
function undoShort(step) {
  if (step.undo_status === "done") return "Done";
  if (step.undo_status === "failed") return "Failed";
  if (step.undo_status === "skipped" && step.undoable) return "Not undone";
  return "";
}

export function stepRows(run, now) {
  return (run?.steps || []).map((step) => {
    const length = took(step, now, isCurrentStep(step) && isActive(run));
    return {
      id: step.path,
      record: step,
      name: step.path,
      sub: step.repeats ? `${step.verb}, repeats` : step.verb,
      ...stepState(step, run),
      attempt: step.attempt,
      took: length.text,
      tookSeconds: length.seconds,
      undo: undoShort(step),
      undoTone: step.undo_status === "failed" ? "fail" : undefined,
    };
  });
}

export const STEP_GROUPS = [
  { id: "all", label: "All", test: () => true },
  { id: "failed", label: "Failed", test: (row) => isFailedStep(row.record) || row.record.undo_status === "failed" },
  { id: "undone", label: "Undone", test: (row) => row.record.undo_status === "done" },
];

export function undoText(step, run) {
  if (step.undo_status === "done") return "Undone";
  if (step.undo_status === "failed") return "The undo failed. What this step made may still be there and cost money.";
  if (step.undoable === false) return "This step has no undo";
  if (step.undo_status === "skipped") {
    return step.status === "failed_continued"
      ? "Not undone: the run went on after this step failed"
      : "Not undone. What this step made may still be there.";
  }
  if (step.undoable === null) return "Not known: this version of Seedpod does not have the verb";
  if (step.status === "not_started") return "The step has not started";
  return run.status === "compensating" ? "Not undone yet" : "It has an undo, which has not run";
}

/** 5 -> "5 seconds", 420 -> "7 minutes", 90 -> "1m 30s". */
export function secondsText(seconds) {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  if (seconds % 3600 === 0) return seconds === 3600 ? "1 hour" : `${seconds / 3600} hours`;
  if (seconds % 60 === 0) return seconds === 60 ? "1 minute" : `${seconds / 60} minutes`;
  return formatDuration(seconds);
}

export function stepFacts(step, run, now) {
  const tries = step.retry?.max_attempts;
  const { gate } = step;
  return [
    { label: "Does", value: step.verb, mono: true },
    { label: "Attempt", value: step.attempt && (tries > 1 ? `${step.attempt} of ${tries}` : String(step.attempt)) },
    { label: "Duration", value: took(step, now, isCurrentStep(step) && isActive(run)).text },
    { label: "Undo", value: undoText(step, run), tone: step.undo_status === "failed" ? "fail" : undefined },
    gate && { label: "Checks every", value: secondsText(gate.interval_seconds) },
    gate?.timeout_seconds && { label: "Gives up after", value: secondsText(gate.timeout_seconds) },
    !gate && step.timeout_seconds && { label: "Time limit of a try", value: secondsText(step.timeout_seconds) },
    tries && { label: "Tries", value: tries > 1 ? `At most ${tries}` : "1" },
    step.interrupted_count > 0 && { label: "Interrupted", value: `${step.interrupted_count} times, and started again` },
    step.started_at && { label: "Started", value: formatWhen(step.started_at) },
    step.finished_at && { label: "Finished", value: formatWhen(step.finished_at) },
  ].filter(Boolean);
}

export function stepFailureTitle(step) {
  if (step.status === "failed_continued") return "Failed, and the run went on";
  if (step.error?.kind === "unreachable") return "Could not reach the infrastructure";
  if (/^gate timed out/.test(errorText(step.error))) return "Timed out";
  if (step.status === "cancelled") return "Cancelled";
  return "Failed";
}

/** A value of an input or an output, as text. */
export function valueText(value) {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value) && value.every((item) => typeof item !== "object")) return value.join(", ");
  if (typeof value === "object") return JSON.stringify(value, null, 1).replace(/\n\s*/g, " ");
  return value === "" ? '""' : String(value);
}

/** One line from a `workflow_progress` event of a step. */
export function progressText({ message, deployments, jobs, detail, error } = {}) {
  const states = Object.entries({ ...deployments, ...jobs });
  const waiting = states.filter(([, state]) => state !== "ready" && state !== "complete").map(([name]) => name);
  const count = states.length && `${states.length - waiting.length} of ${states.length} ready`;
  const text = String(message || "").replace(/^[a-z0-9_]+(\.[a-z0-9_]+)+: /, "");
  const parts = states.length ? [count, waiting.length && `Waiting for ${waiting.join(", ")}`] : [text];
  return [...parts, detail, error].filter(Boolean).join(". ");
}

// ---- the run ----

/**
 * What to say at the top of a run that is not finished, or was cancelled: `{tone, title, text}`, or null.
 * A failure has its own banner, and so has what is left behind.
 */
export function runNote(run) {
  const at = run.steps?.find(isCurrentStep)?.path;
  if (run.status === "blocked") {
    const undoing = run.failed_step ? " while it undoes" : "";
    return {
      tone: "warn",
      title: `Blocked: the infrastructure does not answer${undoing}`,
      text: "Seedpod tries again by itself. After 15 minutes with no answer it gives up, and the run fails.",
    };
  }
  if (run.status === "compensating") {
    return { tone: "warn", title: "Undoing", text: "The run did not succeed. It now undoes what its steps made." };
  }
  if (run.status === "pending") return { tone: "busy", title: "Waiting to start", text: "No step has started." };
  if (run.status === "running") return { tone: "busy", title: at ? `Running ${at}` : "Running", text: "" };
  return null;
}

export function cancelNote(run) {
  if (!run.cancel_requested || !isActive(run)) return "";
  return run.status === "compensating" || (run.status === "blocked" && run.failed_step)
    ? "A cancel was asked for. The undo goes on to its end."
    : "A cancel was asked for. The run stops as soon as its step allows.";
}

export function noStepsText(run) {
  if (run.workflow === "snapshot-restore") {
    return "A snapshot restore has no steps. Seedpod does it in one go, and records only how it ended.";
  }
  return run.definition_matches === false
    ? "No step has started, and this version of Seedpod does not have the file of this workflow, so the steps are not known."
    : "This run has no steps.";
}

export function runFacts(run, names, now) {
  const on = targetOf(names, run);
  return [
    { label: on.type === "instance" ? "Instance" : "Cluster", value: on.name, href: on.href },
    run.deployment_id && {
      label: "Deployment",
      value: shortId(run.deployment_id),
      href: `/deployments/${encodeURIComponent(run.deployment_id)}`,
    },
    // The server records a person only for a snapshot restore. It starts the others itself.
    { label: "Started by", value: run.initiated_by || "Seedpod; no person is recorded" },
    { label: "Started", value: formatWhen(run.started_at) },
    { label: "Finished", value: formatWhen(run.finished_at) },
    { label: "Duration", value: took(run, now, isActive(run)).text },
    run.workflow_version && { label: "Workflow version", value: String(run.workflow_version) },
    { label: "ID", value: run.id, mono: true, copy: true },
  ].filter(Boolean);
}

export const errorSentence = (error) => (errorText(error) ? sentence(errorText(error)) : "");

// ---- timers ----

/** What happens when a timer fires, by its key: `seedpod/core/machine.py`. */
function timerAction({ aggregate_type: type, timer_key: key }, record) {
  if (type === "cluster" && key === "ttl") {
    return "Destroys the cluster, because its time to live ends. A snapshot is taken first if its profile asks for one.";
  }
  if (type === "cluster" && key === "destroy") return "Starts to destroy the cluster.";
  if (type === "instance" && key === "expiry") {
    return record?.status === "destroy-failed"
      ? "Tries again to destroy the instance. The last try failed."
      : "Destroys the instance, because its lease ends.";
  }
  return `A timer "${key}" that this page does not know.`;
}

/** A timer fires at the next pass of the service, so one that has just passed is not late. */
const GRACE_MS = 60000;

export function timerRows(timers = [], names, now) {
  return timers.map((timer) => {
    const on = target(names, timer.aggregate_type, timer.aggregate_id);
    const at = parseUTC(timer.fire_at).getTime();
    const left = at - now;
    const span = (ms) => formatDuration(Math.floor(Math.abs(ms) / 60000) * 60);
    const overdue = left < -GRACE_MS;
    let due = "Due now";
    if (overdue) due = `Overdue by ${span(left)}`;
    else if (left >= 60000) due = `In ${span(left)}`;
    return {
      id: `${timer.aggregate_type}/${timer.aggregate_id}/${timer.timer_key}`,
      name: on.name,
      sub: timer.aggregate_type === "instance" ? "Instance" : "Cluster",
      tone: overdue ? "warn" : "none",
      state: overdue ? "Overdue" : "",
      href: on.href,
      action: timerAction(timer, on.record),
      due,
      dueTone: overdue ? "warn" : undefined,
      overdue,
      fireAt: at,
      at: formatWhen(timer.fire_at),
    };
  });
}
