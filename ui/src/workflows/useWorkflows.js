import { useEffect, useMemo, useState } from "preact/hooks";
import { eventStore } from "../lib/event-store.js";
import { listProblems } from "../lib/list-problems.js";
import { useResource } from "../lib/useResource.js";
import { isActive, runRows, timerRows } from "./model.js";

// A run starts and ends with a job event.
const RUNS = { events: ["job_started", "job_completed", "job_failed"] };
// A timer is set, moved or removed by a change of state.
const TIMERS = { events: ["cluster_state_changed", "instance_state_changed"] };
const NAMES = TIMERS;

/*
 * Events are not enough in three places, so these are also read while the tab is visible: the server sends nothing
 * when a run is blocked or starts to undo, nothing when most steps start or end, and nothing when a cluster's time is
 * extended.
 */
const LIST_MS = 10000;
const RUN_MS = 5000;
const TIMERS_MS = 60000;

function useEvery(ms, run) {
  useEffect(() => {
    if (!ms) return undefined;
    const timer = setInterval(() => document.visibilityState === "visible" && run(), ms);
    return () => clearInterval(timer);
  }, [ms, run]);
}

/** The time in ms, new each second while something counts, else each half minute. */
export function useClock(counting) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), counting ? 1000 : 30000);
    return () => clearInterval(timer);
  }, [counting]);
  return now;
}

const byId = (records) => new Map((records || []).map((record) => [record.id, record]));

/** The runs, the timers, and the names of what they are about. */
export function useWorkflows({ timersOpen }) {
  const runs = useResource("/api/workflows", RUNS);
  const timers = useResource("/api/timers", TIMERS);
  const clusters = useResource("/api/clusters?show_destroyed=true", NAMES);
  const instances = useResource("/api/instances", NAMES);

  const records = runs.data?.workflows;
  const active = Boolean(records?.some(isActive));
  useEvery(active ? LIST_MS : null, runs.reload);
  useEvery(timersOpen ? TIMERS_MS : null, timers.reload);
  const now = useClock(active);

  const names = useMemo(
    () => ({ cluster: byId(clusters.data?.clusters), instance: byId(instances.data?.instances) }),
    [clusters.data, instances.data],
  );
  const nameNotes = [
    ["clusters", clusters],
    ["instances", instances],
  ]
    .filter(([, resource]) => resource.error && !resource.data)
    .map(([label, resource]) => `The names of the ${label} could not be read, so their IDs show: ${resource.error.message}`);

  const rows = useMemo(() => runRows(records, names, now), [records, names, now]);
  const armed = timers.data?.timers;
  const timerList = useMemo(() => timerRows(armed, names, now), [armed, names, now]);
  const overdue = timerList.filter((row) => row.overdue).length;

  const list = (label, resource) => {
    const { error } = listProblems([{ label, resource }]);
    return {
      loading: resource.loading,
      error: error && {
        ...error,
        onRetry: () => Promise.all([resource.reload(), clusters.reload(), instances.reload()]),
      },
    };
  };

  return {
    names,
    runs: {
      ...list("runs", runs),
      records,
      rows,
      notes: [
        ...(overdue ? [`${overdue} scheduled ${overdue === 1 ? "timer is" : "timers are"} overdue. See Timers.`] : []),
        ...nameNotes,
      ],
    },
    timers: {
      ...list("timers", timers),
      count: armed?.length,
      rows: timerList,
      notes: [
        ...(overdue ? ["An overdue timer has not fired. Seedpod tries it again. Health shows whether timers run."] : []),
        ...nameNotes,
      ],
    },
  };
}

/** One run with its steps, read again while it is not finished. */
export function useRun(id) {
  const run = useResource(id ? `/api/workflows/${encodeURIComponent(id)}` : null, {
    events: ["job_started", "job_completed", "job_failed", "workflow_progress"],
    match: (event) => event.run_id === id,
  });
  useEvery(isActive(run.data) ? RUN_MS : null, run.reload);
  return run;
}

/** The last thing that a step said, from the events this tab has received, or null. */
export function useProgress(runId, path) {
  const [, setCount] = useState(0);
  useEffect(() => eventStore.subscribe(() => setCount((count) => count + 1)), []);
  const found = eventStore
    .getEvents()
    .find(({ type, data }) => type === "workflow_progress" && data.run_id === runId && data.step_path === path);
  return found?.data || null;
}
