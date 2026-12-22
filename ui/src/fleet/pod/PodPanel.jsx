import { route as go } from "preact-router";
import { Panel } from "../../kit/index.js";
import { splitPodName } from "../pod-name.js";
import { POD_TABS } from "../routes.js";

/** A PLACEHOLDER. The pod panel replaces it. */
export function PodPanel({ clusterId, namespace, name, tab, logs, links }) {
  const tabs = POD_TABS.map((id) => ({
    id,
    label: id[0].toUpperCase() + id.slice(1),
    href: links.pod(clusterId, namespace, name, id, logs),
  }));
  return (
    <Panel title={splitPodName(name)[0]} tabs={tabs} tab={tab} onClose={() => go(links.cluster(clusterId, "pods"))}>
      <p>{`${namespace}/${name}`}</p>
    </Panel>
  );
}
