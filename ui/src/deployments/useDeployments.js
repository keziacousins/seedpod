import { useMemo } from "preact/hooks";
import { listProblems } from "../lib/list-problems.js";
import { useResource } from "../lib/useResource.js";
import { deploymentRows } from "./model.js";

const DEPLOYMENTS = { events: ["deployment_status_changed"] };
const CLUSTERS = { events: ["cluster_state_changed"] };

const byId = (...answers) => new Map(answers.flatMap((answer) => answer?.clusters || []).map((row) => [row.id, row]));

/**
 * Everything the list shows. The replaced and destroyed deployments are asked for only while the "All" group is shown
 * (`history`). The list sends only the ID of a cluster, so the names come from `/api/clusters`, and from the answer
 * with destroyed clusters when one is missing there.
 */
export function useDeployments({ history = false } = {}) {
  const current = useResource("/api/deployments", DEPLOYMENTS);
  const all = useResource(history ? "/api/deployments?show_history=true" : null, DEPLOYMENTS);
  const clusters = useResource("/api/clusters", CLUSTERS);

  const records = (history && all.data?.deployments) || current.data?.deployments;
  const known = byId(clusters.data);
  const missing = Boolean(clusters.data) && (records || []).some((row) => !known.has(row.cluster_id));
  const gone = useResource(missing ? "/api/clusters?show_destroyed=true" : null, CLUSTERS);

  const names = useMemo(() => byId(gone.data, clusters.data), [clusters.data, gone.data]);
  const rows = useMemo(() => deploymentRows(records, names), [records, names]);

  const parts = [{ label: "deployments", resource: current }];
  // Both lists failing in the same way is one failure, said once.
  const same = current.error && all.error?.message === current.error.message;
  if (history && !same) parts.push({ label: "replaced and destroyed deployments", resource: all });
  const { error, notes } = listProblems(parts);
  if (clusters.error && !clusters.data) notes.push(`Cluster names are not shown: ${clusters.error.message}`);

  return {
    rows,
    loading: current.loading,
    historyPending: all.data === null,
    unknown: {
      current: Boolean(current.error) && !current.data,
      all: Boolean(all.error) && !all.data,
    },
    error,
    notes,
    reload: () => Promise.all([current.reload(), all.reload(), clusters.reload()]),
  };
}
