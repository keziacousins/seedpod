import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { Banner, Button, Panel, stateOf, useSlow } from "../kit/index.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";
import { CancelDialog, RedeployDialog, RetriggerDialog } from "./dialogs.jsx";
import { History } from "./History.jsx";
import { actionsFor, busyOn, isFailed, runsOf, shortId, stuckNote } from "./model.js";
import { Overview } from "./Overview.jsx";

const ON_STATUS = ["deployment_status_changed"];

/** One deployment: why it failed, what it deployed and where, and what can be done with it. */
export function DeploymentPanel({ id, tab, row, links, reload }) {
  const resource = useResource(`/api/deployments/${encodeURIComponent(id)}`, {
    events: ON_STATUS,
    match: (event) => event.deployment_id === id,
  });
  const deployment = resource.data;
  const clusterId = (deployment || row?.record)?.cluster_id;
  const ofCluster = (event) => event.cluster_id === clusterId;

  const clusterResource = useResource(clusterId ? `/api/clusters/${encodeURIComponent(clusterId)}` : null, {
    events: ["cluster_state_changed"],
    match: ofCluster,
  });
  // undefined: not known yet, or there is none. null: it cannot be read.
  const refused = clusterResource.error && clusterResource.error.status !== 404;
  const cluster = clusterResource.data || (refused ? null : undefined);
  const name = clusterResource.data?.slug || (clusterId ? shortId(clusterId) : "");

  // For the warnings of the dialogs: what else is being deployed on this cluster.
  const mayBeBusy = cluster === null || cluster?.status === "active";
  const siblings = useResource(mayBeBusy ? `/api/deployments?cluster_id=${encodeURIComponent(clusterId)}` : null, {
    events: ON_STATUS,
    match: ofCluster,
  });
  const workflows = useResource(tab === "overview" && deployment ? "/api/workflows" : null, {
    // Progress has no deployment_id, so it counts only while the rollout runs.
    events: deployment?.status === "deploying" ? [...ON_STATUS, "workflow_progress"] : ON_STATUS,
    match: ofCluster,
  });
  const runs = workflows.data && runsOf(workflows.data.workflows, id);
  const wantsPods = tab === "overview" && deployment && isFailed(deployment) && cluster?.status === "active";
  const pods = useResource(wantsPods ? `/api/clusters/${encodeURIComponent(clusterId)}/pods` : null, {
    events: ["cluster_state_changed", ...ON_STATUS],
    match: ofCluster,
  });

  const now = useMinute();
  const slow = useSlow(!deployment && resource.loading);
  const [asking, setAsking] = useState(null); // "cancel", "retrigger" or "redeploy"

  const status = deployment?.status || row?.record.status;
  const { tone, label } = status ? stateOf("deployment", status) : {};
  const can = deployment ? actionsFor(deployment, cluster) : {};
  const changed = () => {
    resource.reload();
    reload();
  };
  const actions = deployment && (
    <>
      {can.cancel && (
        <Button kind="danger" onClick={() => setAsking("cancel")}>
          Cancel deployment
        </Button>
      )}
      {can.retrigger && <Button onClick={() => setAsking("retrigger")}>Retrigger</Button>}
      {can.redeploy && <Button onClick={() => setAsking("redeploy")}>Redeploy</Button>}
    </>
  );

  const missing = resource.error && !deployment;
  const history = tab === "history" && !missing;
  const audits = deployment?.audit_history;
  const tabs = missing
    ? undefined
    : [
        { id: "overview", label: "Overview", href: links.deployment(id) },
        { id: "history", label: "History", count: audits?.length, href: links.deployment(id, "history") },
      ];
  const busyIds = busyOn(siblings.data?.deployments);
  const dialog = { deployment, links, onClose: () => setAsking(null), onDone: changed };

  return (
    <>
      <Panel
        title={shortId(id)}
        tone={tone}
        state={label}
        actions={actions}
        tabs={tabs}
        tab={tab}
        flush={history}
        onClose={() => go(links.list())}
      >
        {history ? (
          <History
            deployment={deployment}
            loading={resource.loading}
            error={resource.error && { message: resource.error.message, onRetry: resource.reload, asOf: resource.asOf }}
          />
        ) : (
          <>
            {resource.error && (
              <Banner
                title={deployment ? "Could not refresh. What is shown may be old." : "Could not load the deployment"}
                text={
                  resource.error.status === 404
                    ? "There is no deployment with this ID, or this key cannot see it."
                    : resource.error.message
                }
                action={<Button onClick={resource.reload}>Try again</Button>}
              />
            )}
            {slow && <p class="sp-intro">Loading</p>}
            {deployment && (
              <Overview
                deployment={deployment}
                name={name}
                clusterKnown={Boolean(clusterResource.data)}
                links={links}
                runs={runs}
                stuck={stuckNote(deployment, { cluster, runs, now: Math.max(now, workflows.asOf || 0) })}
                hasPods={Boolean(pods.data?.pods.length)}
              />
            )}
          </>
        )}
      </Panel>
      {asking === "retrigger" && <RetriggerDialog {...dialog} busyIds={busyIds} />}
      {asking === "redeploy" && <RedeployDialog {...dialog} cluster={cluster} name={name} busyIds={busyIds} />}
      {asking === "cancel" && <CancelDialog {...dialog} name={name} busyIds={busyIds.filter((other) => other !== id)} />}
    </>
  );
}
