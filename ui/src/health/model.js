/**
 * `GET /api/health/detailed` as rows. The answer's `status` and `database.connected` are fixed values, so neither is
 * shown: a mark here says something that was found out.
 */
import { formatAgo, formatLeft, formatWhen, sentence } from "../lib/format.js";
import { formatTime, parseUTC } from "../lib/time-utils.js";

/** Three of the passes that are 10 minutes apart. The interval cannot be set, and the answer does not send it. */
const PASS_LATE_MS = 30 * 60000;

/** A timer this far past its time has not been run: the server looks every second. */
const LATE_MS = 60000;

const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

function executor({ running, pending_outbox: waiting, dead_outbox: dead }) {
  const queue = waiting ? `${count(waiting, "item")} in the queue.` : "The queue is empty.";
  const work = running
    ? { tone: "ok", state: "Running", detail: `Starts the work that changes ask for. ${queue}` }
    : { tone: "fail", state: "Stopped", detail: `New work does not start, and pages get no live changes. ${queue} Restart Seedpod.` };
  const abandoned = dead
    ? {
        tone: "warn",
        state: "Needs attention",
        detail: `Seedpod gave up on ${count(dead, "request")} to start or cancel a workflow. A cluster or deployment may be stuck, and a cluster may go on costing money. Search the server log for "drain failed". This count never goes down.`,
      }
    : { tone: "ok", state: "None", detail: "No request to start or cancel a workflow was given up." };
  return [
    { id: "executor", name: "Work queue", sub: "Executor", ...work },
    { id: "dead", name: "Given-up work", sub: "Dead outbox items", ...abandoned },
  ];
}

function timers({ running, next_fire_at: next }, now) {
  const row = { id: "timers", name: "Timers", sub: "Time limits and retries" };
  if (!running) {
    return { ...row, tone: "fail", state: "Stopped", detail: "Clusters and instances are not destroyed when their time ends, so they go on costing money. Restart Seedpod." };
  }
  const at = parseUTC(next)?.getTime();
  if (at === undefined) return { ...row, tone: "ok", state: "Running", detail: "Nothing is scheduled." };
  if (now - at > LATE_MS) {
    return { ...row, tone: "warn", state: "Late", detail: `A timer was due ${formatWhen(next)} and has not run. Clusters and instances may outlive their time. Look in the server log.` };
  }
  return { ...row, tone: "ok", state: "Running", detail: `Next one in ${formatLeft(Math.max(0, at - now) / 60000 || 0.5)}, ${formatWhen(next)}.` };
}

function reconciler({ running, last_sync: last }, now) {
  const row = { id: "reconciler", name: "Reconciler", sub: "Checks records against providers" };
  const passed = last ? `Last pass ${formatAgo(last, now).toLowerCase()}.` : "No pass yet.";
  const unnoticed = "Machines that are lost or left over are not noticed.";
  if (!running) {
    return { ...row, tone: "warn", state: "Stopped", detail: `${unnoticed} ${passed} Check SEEDPOD_BACKGROUND_TASKS: "false" turns it off. Else restart Seedpod.` };
  }
  // A pass that fails leaves `last_sync` where it was, so an old one is how a failing reconciler looks.
  const at = parseUTC(last)?.getTime();
  if (at !== undefined && now - at > PASS_LATE_MS) {
    return { ...row, tone: "warn", state: "Late", detail: `${passed} ${unnoticed} Search the server log for "reconciliation pass failed".` };
  }
  return { ...row, tone: "ok", state: "Running", detail: passed };
}

/** The rows that come from the answer. `answer` is the whole body. */
function serverRows(answer) {
  const now = parseUTC(answer.timestamp)?.getTime() ?? Date.now(); // the server's clock, not this browser's
  const rows = [];
  const { database, engine } = answer;
  if (database) {
    const detail = `${count(database.cluster_count, "cluster record")}, ${count(database.deployment_count, "deployment record")}, ${count(database.api_key_count, "API key")}.`;
    rows.push({ id: "database", name: "Database", sub: "Records", detail });
  }
  if (answer.executor) rows.push(...executor(answer.executor));
  if (answer.timers) rows.push(timers(answer.timers, now));
  if (engine) {
    rows.push({
      id: "engine",
      name: "Workflows",
      sub: "Engine",
      detail: engine.active_runs ? `${count(engine.active_runs, "run")} not finished: waiting, running, blocked or being undone.` : "No run is unfinished.",
      link: { href: "/workflows", text: "Workflows" },
    });
  }
  if (answer.reconciler) rows.push(reconciler(answer.reconciler, now));
  return rows;
}

function liveState(live, silent) {
  if (live === "denied") return { tone: "warn", state: "Not allowed", detail: "This key may not get live updates. Reload a page to see changes." };
  if (live !== "on") return { tone: "warn", state: "Reconnecting", detail: "Pages do not change until the connection is back." };
  if (silent) return { tone: "warn", state: "Connected", detail: "Connected, but the work queue sends no changes." };
  return { tone: "ok", state: "Connected", detail: "Pages change by themselves." };
}

/** `{data, error, asOf}` of the request, and `live` as the shell shows it. Empty until there is something to say. */
export function healthRows({ data, error, asOf }, live) {
  if (!data && !error) return [];
  const api = { id: "api", name: "API", sub: data ? `Version ${data.version}` : "" };
  if (!error) Object.assign(api, { tone: "ok", state: "Answering", detail: "The last request was answered." });
  else Object.assign(api, { tone: "fail", state: error.status ? "Failing" : "Not answering", detail: sentence(error.message) });

  // As the old answer says nothing about now, only a fresh one is used for the queue.
  const silent = !error && data.executor?.running === false;
  const updates = { id: "live", name: "Live updates", sub: "Event stream of this tab", ...liveState(live, silent) };

  let rows = data ? serverRows(data) : [];
  if (error) {
    // Nothing was checked now: the words of the last answer stay, without its marks.
    const note = { text: `As of ${formatTime(new Date(asOf).toISOString())}` };
    rows = rows.map((row) => ({ ...row, tone: row.state ? "idle" : undefined, stateNote: note }));
  }
  return [api, updates, ...rows];
}
