import { useMemo } from "preact/hooks";
import { listProblems } from "../lib/list-problems.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";
import { byId, snapshotRows } from "./model.js";

// No event says that a snapshot was made or deleted. A destroy can make one, and then its cluster changes.
const ON_CLUSTERS = { events: ["cluster_state_changed"] };

/**
 * Everything the list shows, and the clusters: the list says whether a source cluster is gone, and the forms offer the
 * active ones.
 */
export function useSnapshots() {
  const snapshots = useResource("/api/snapshots", ON_CLUSTERS);
  const clusters = useResource("/api/clusters?show_destroyed=true", ON_CLUSTERS);
  const now = useMinute();

  const known = useMemo(() => byId(clusters.data?.clusters), [clusters.data]);
  const rows = snapshotRows(snapshots.data?.snapshots, known, Math.max(now, snapshots.asOf || 0));

  const { error, notes } = listProblems([{ label: "snapshots", resource: snapshots }]);
  if (clusters.error && !clusters.data) notes.push(`Whether a source cluster still exists is not shown: ${clusters.error.message}`);

  return { rows, clusters, known, loading: snapshots.loading, error, notes, reload: snapshots.reload };
}
