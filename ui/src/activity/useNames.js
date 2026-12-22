import { useMemo } from "preact/hooks";
import { useResource } from "../lib/useResource.js";

/** Read again only when an event names something the list does not have. */
function useList(url, events, key, idOf) {
  return useResource(url, {
    events,
    match: (event, data) => Boolean(event[idOf]) && !data?.[key]?.some((item) => item.id === event[idOf]),
  });
}

const byId = (items, name) => new Map((items || []).map((item) => [item.id, name(item)]));

/** The names behind the ids of the events (W3). `missing` says which could not be read. */
export function useNames() {
  const clusters = useList("/api/clusters?show_destroyed=true", ["cluster_state_changed"], "clusters", "cluster_id");
  const instances = useList("/api/instances", ["instance_state_changed"], "instances", "instance_id");
  const snapshots = useList("/api/snapshots", ["snapshot_restore_completed"], "snapshots", "snapshot_id");

  const names = useMemo(
    () => ({
      clusters: byId(clusters.data?.clusters, (item) => item.slug),
      instances: byId(instances.data?.instances, (item) => item.slug),
      snapshots: byId(snapshots.data?.snapshots, (item) => item.name),
    }),
    [clusters.data, instances.data, snapshots.data],
  );
  const missing = [["clusters", clusters], ["instances", instances], ["snapshots", snapshots]]
    .filter(([, list]) => list.error && !list.data)
    .map(([label]) => label);
  return { names, missing };
}
