import { route as go } from "preact-router";
import { useEffect, useState } from "preact/hooks";
import { Button, Panel } from "../../kit/index.js";
import { splitPodName } from "../pod-name.js";
import { POD_TABS } from "../routes.js";
import { useResource } from "../../lib/useResource.js";
import { Environment } from "./Environment.jsx";
import { Events } from "./Events.jsx";
import { Logs } from "./Logs.jsx";
import { Gone, Overview } from "./Overview.jsx";
import { containersOf, isGone, podEvents, podState } from "./pod.js";

const LABELS = { overview: "Overview", logs: "Logs", environment: "Environment", events: "Events" };
// There is no event for a pod. Progress of a workflow is what there is (DR-0035), and it covers the whole cluster.
const LIVE = ["workflow_progress", "cluster_state_changed", "deployment_status_changed"];
const READ_AGAIN = 15; // seconds: a restart from outside Seedpod sends no event

/** One pod, over the pod list of its cluster. A container is a choice inside it (L3). */
export function PodPanel({ clusterId, namespace, name, tab, logs, row, links, onGone }) {
  const clusterPath = `/api/clusters/${encodeURIComponent(clusterId)}`;
  const base = `${clusterPath}/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`;
  const live = { events: LIVE, match: (event) => !row || event.cluster_id === row.id };
  const resource = useResource(base, { ...live, every: READ_AGAIN });
  const events = useResource(`${clusterPath}/events?namespace=${encodeURIComponent(namespace)}&limit=500`, live);
  // Kept here, so that the choice stays while another tab is open.
  const [envContainer, setEnvContainer] = useState("");

  const pod = resource.data?.pod;
  const gone = isGone(resource.error);
  // The list beside it may still have this pod, as running.
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone]);
  const about = events.data && podEvents(events.data.events, name);
  const variables = pod && containersOf(pod).reduce((sum, { env }) => sum + (env?.length || 0), 0);
  const counts = { environment: variables, events: about?.length };
  const tabs = POD_TABS.map((id) => ({
    id,
    label: LABELS[id],
    count: counts[id],
    href: links.pod(clusterId, namespace, name, id, logs),
  }));
  const toList = () => go(links.cluster(clusterId, "pods"));
  const common = { clusterId, namespace, name, links, pod, resource };
  // The lines on screen are worth keeping when the pod goes while they are read.
  const showGone = gone && tab !== "logs";

  return (
    <Panel
      title={splitPodName(name)[0]}
      {...(gone ? { tone: "idle", state: "Gone" } : podState(pod))}
      actions={gone && <Button onClick={toList}>Show pods</Button>}
      tabs={tabs}
      tab={tab}
      onClose={toList}
      flush={!showGone && tab !== "overview"}
    >
      {showGone && <Gone namespace={namespace} />}
      {tab === "overview" && <Overview {...common} />}
      {!showGone && tab === "logs" && <Logs {...common} base={base} logs={logs} live={live} gone={gone} />}
      {!showGone && tab === "environment" && <Environment {...common} chosen={envContainer} onChoose={setEnvContainer} />}
      {!showGone && tab === "events" && <Events events={events} rows={about} />}
    </Panel>
  );
}
