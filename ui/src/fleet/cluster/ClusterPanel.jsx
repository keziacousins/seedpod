import { route as go } from "preact-router";
import { useEffect } from "preact/hooks";
import { Banner, Button, Facts, Panel } from "../../kit/index.js";
import { clusterState } from "../data.js";
import { CLUSTER_TABS } from "../routes.js";
import { useResource } from "../useResource.js";

const LABELS = { overview: "Overview", pods: "Pods", deployments: "Deployments", events: "Events", history: "State history" };

/** A PLACEHOLDER that shows how a panel loads, links and fails. The cluster panel replaces it. */
export function ClusterPanel({ id, tab, pod, covered, row, links, onName }) {
  const { data, error, reload } = useResource(`/api/clusters/${encodeURIComponent(id)}`, {
    events: ["cluster_state_changed"],
    match: (event, cluster) => !cluster || event.cluster_id === cluster.id,
  });
  const cluster = data || row?.record; // the list knows it already: no "Loading" on the way in
  useEffect(() => {
    if (cluster) onName(cluster.slug);
  }, [cluster?.slug, onName]);

  const { tone, state } = cluster ? clusterState(cluster) : {};
  return (
    <Panel
      title={cluster?.slug || id}
      tone={tone}
      state={state}
      tabs={CLUSTER_TABS.map((name) => ({ id: name, label: LABELS[name], href: links.cluster(id, name) }))}
      tab={tab}
      covered={covered}
      onClose={() => go(links.fleet())}
    >
      {error && <Banner title="Could not load this cluster" text={error.status === 404 ? "There is no cluster with this name or ID." : error.message} action={<Button onClick={reload}>Try again</Button>} />}
      {cluster && <Facts items={[{ label: "Cluster ID", value: cluster.id }, { label: "Open pod", value: pod?.name || "None" }]} />}
    </Panel>
  );
}
