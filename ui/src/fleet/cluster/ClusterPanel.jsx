import { route as go } from "preact-router";
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Panel } from "../../kit/index.js";
import { useNotify } from "../../shell/context.js";
import { clusterState } from "../data.js";
import { CLUSTER_TABS } from "../routes.js";
import { useMinute } from "../../lib/useMinute.js";
import { useResource } from "../../lib/useResource.js";
import { CreateSnapshot } from "../../snapshots/CreateSnapshot.jsx";
import { useSettled } from "../useSettled.js";
import { DestroyDialog, ExtendDialog, RehabilitateDialog } from "./dialogs.jsx";
import { Loading, Overview } from "./Overview.jsx";
import { actionsFor, countOf } from "./rows.js";
import { DeploymentsTab, EventsTab, HistoryTab, PodsTab } from "./tabs.jsx";

const LABELS = { overview: "Overview", pods: "Pods", deployments: "Deployments", events: "Events", history: "State history" };
const EVENT_LIMIT = 200;
const READ_AGAIN = 15; // seconds: pods and their events also change with no word from Seedpod
const AUDIT_LIMIT = 50; // the server's own

export function ClusterPanel({ id, tab, pod, covered, row, links, onName, podsRef, reload: reloadList }) {
  const url = `/api/clusters/${encodeURIComponent(id)}`;
  const known = useRef(row?.record?.id);
  // Events carry the record's id, and `id` may be a slug.
  const match = (event) => !known.current || event.cluster_id === known.current;
  const events = (...names) => ({ events: names, match });

  const detail = useResource(url, { ...events("cluster_state_changed", "deployment_status_changed"), every: 60 }); // the cost grows
  // The list knows the cluster already, so there is no "Loading" on the way in. Its record is newer after a live change.
  const cluster = detail.error && !detail.data ? null : detail.data || row?.record || null;
  if (cluster) known.current = cluster.id;
  useEffect(() => {
    if (cluster) onName(cluster.slug);
  }, [cluster?.slug, onName]);

  const active = cluster?.status === "active";
  const open = (...tabs) => tabs.includes(tab);
  // Pods and events are read from the cluster itself; the others are cheap, and give the tabs their counts.
  const pods = useResource(
    active && open("overview", "pods") ? `${url}/pods` : null,
    { ...events("cluster_state_changed", "deployment_status_changed", "workflow_progress"), every: READ_AGAIN },
  );
  podsRef.current = pods.reload;
  const kubeEvents = useResource(
    active && open("events") ? `${url}/events?limit=${EVENT_LIMIT}` : null,
    { ...events("cluster_state_changed", "deployment_status_changed"), every: READ_AGAIN },
  );
  const deployments = useResource(cluster ? `${url}/deployments` : null, events("cluster_state_changed", "deployment_status_changed"));
  const audit = useResource(cluster ? `${url}/audit` : null, events("cluster_state_changed", "deployment_status_changed"));
  const restores = useResource(
    // This address takes only the ID, not the name.
    cluster && open("history") ? `/api/snapshots/clusters/${encodeURIComponent(cluster.id)}/restore-history` : null,
    events("cluster_state_changed", "workflow_progress", "snapshot_restore_completed"),
  );

  // A tab that was open once keeps its count.
  const counts = useRef({});
  if (pods.data) counts.current.pods = countOf(pods.data.pods);
  if (kubeEvents.data) counts.current.events = countOf(kubeEvents.data.events, EVENT_LIMIT);
  if (cluster && !active) counts.current = {};
  const tabCounts = {
    ...counts.current,
    deployments: countOf(deployments.data?.deployments),
    history: countOf(audit.data?.audit, AUDIT_LIMIT),
  };

  // Filter, sort and group of each list, so they are as they were on return.
  const [views, setViews] = useState({});
  const view = (name) => ({ view: views[name] || {}, onViewChange: (next) => setViews((old) => ({ ...old, [name]: next })) });

  const now = useMinute();
  const notify = useNotify();
  useSettled(cluster?.status);
  const [doing, setDoing] = useState(null);
  const done = (message) => {
    setDoing(null);
    notify(message);
    detail.reload(); // extending sends no event
    reloadList();
  };

  const { tone, state } = cluster ? clusterState(cluster) : {};
  const can = cluster ? actionsFor(cluster) : {};
  const button = (name, label, kind) =>
    can[name] && (
      <Button kind={kind} onClick={() => setDoing(name)}>
        {label}
      </Button>
    );
  const missing = detail.error && !detail.data;
  const flush = !missing && tab !== "overview";
  const shared = { cluster, links, id, now };
  const dialog = { cluster, now, onClose: () => setDoing(null), onDone: done };

  return (
    <>
      <Panel
        title={cluster?.slug || id}
        tone={tone}
        state={state}
        actions={
          <>
            {button("snapshot", "Create snapshot")}
            {button("extend", "Extend time")}
            {button("destroy", "Destroy", "danger")}
            {button("rehabilitate", "Rehabilitate")}
          </>
        }
        tabs={
          missing
            ? undefined
            : CLUSTER_TABS.map((name) => ({ id: name, label: LABELS[name], href: links.cluster(id, name), count: tabCounts[name] }))
        }
        tab={tab}
        covered={covered}
        flush={flush}
        onClose={() => go(links.fleet())}
      >
        {missing ? (
          <Banner
            title="Could not load this cluster"
            text={detail.error.status === 404 ? "There is no cluster with this name or ID." : detail.error.message}
            action={<Button onClick={detail.reload}>Try again</Button>}
          />
        ) : tab === "pods" ? (
          <PodsTab
            {...shared}
            {...view("pods")}
            pods={pods}
            cover={covered ? "names" : "none"}
            selected={pod && `${pod.namespace}/${pod.name}`}
          />
        ) : tab === "deployments" ? (
          <DeploymentsTab {...shared} {...view("deployments")} deployments={deployments} />
        ) : tab === "events" ? (
          <EventsTab {...shared} {...view("events")} events={kubeEvents} />
        ) : tab === "history" ? (
          <HistoryTab {...view("history")} audit={audit} restores={restores} />
        ) : cluster ? (
          <Overview
            {...shared}
            pods={pods}
            deployments={deployments}
            refreshError={detail.error && { message: detail.error.message, reload: detail.reload }}
          />
        ) : (
          <Loading />
        )}
      </Panel>
      {doing === "snapshot" && <CreateSnapshot cluster={cluster} onClose={dialog.onClose} />}
      {doing === "destroy" && <DestroyDialog {...dialog} />}
      {doing === "extend" && <ExtendDialog {...dialog} />}
      {doing === "rehabilitate" && <RehabilitateDialog {...dialog} />}
    </>
  );
}
