import { useMemo } from "preact/hooks";
import { useMetrics } from "../hooks/useMetrics.js";
import { metricsUrl } from "../lib/metrics.js";
import { listProblems } from "../lib/list-problems.js";
import { fleetRows, goneClusters, metricsNotes } from "./data.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";

const CLUSTER = { events: ["cluster_state_changed"] };
const INSTANCE = { events: ["instance_state_changed"] };

/**
 * Everything the list shows, loaded in this one place. The destroyed clusters are asked for only while their group is
 * shown (`destroyed`); until they are here, `gonePending` is true.
 *
 * `loading` lasts until both lists have answered, so that the rows come in one step (E1). The figures come later by
 * themselves. `reload()` reads the lists again without a loading state.
 */
export function useFleet({ destroyed = false } = {}) {
  const now = useMinute();
  const clusters = useResource("/api/clusters", CLUSTER);
  const instances = useResource("/api/instances", INSTANCE);
  const gone = useResource(destroyed ? "/api/clusters?show_destroyed=true" : null, CLUSTER);
  const metrics = useMetrics(metricsUrl());

  const loading = clusters.loading || instances.loading;
  const rows = useMemo(() => {
    if (loading) return [];
    const live = clusters.data?.clusters;
    const all = [...(live || []), ...goneClusters(gone.data?.clusters, live)];
    return fleetRows({ clusters: all, instances: instances.data?.instances, metrics, now: Date.now() });
  }, [loading, clusters.data, instances.data, gone.data, metrics.data, metrics.loading, now]);

  const parts = [
    { label: "clusters", resource: clusters },
    { label: "instances", resource: instances },
  ];
  // The same refusal as for the clusters is not worth a second line.
  if (destroyed && gone.error?.status !== 403) parts.push({ label: "destroyed clusters", resource: gone });
  const { error, notes } = listProblems(parts);
  const reload = () => Promise.all([clusters.reload(), instances.reload(), gone.reload()]);

  // What did not come is not "none" (S5). A kind this key may not see is missing only in its own group.
  const missing = ({ error: failure, data }) => Boolean(failure) && !data;
  const lost = [clusters, instances].some((part) => missing(part) && part.error.status !== 403);
  const both = missing(clusters) && missing(instances);
  const unknown = { clusters: missing(clusters), instances: missing(instances), all: lost || both, attention: lost || both };

  return {
    rows,
    unknown,
    loading,
    error,
    notes: loading ? [] : [...notes, ...metricsNotes(metrics, Date.now())],
    gonePending: gone.data === null && gone.error?.status !== 403,
    reload,
  };
}
