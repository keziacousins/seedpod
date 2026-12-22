import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { Banner, Button, Panel, stateOf, useSlow } from "../kit/index.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";
import { CancelDialog, RedeployDialog, RetriggerDialog } from "./dialogs.jsx";
import { History } from "./History.jsx";
import { actionsFor, activeRun, busyOn, isFailed, runsOf, shortId, stuckNote } from "./model.js";
import { Overview } from "./Overview.jsx";

const ON_STATUS = ["deployment_status_changed"];
// What changes which run has a cluster. The end of a run sends job_completed or job_failed.
const ON_RUNS = [...ON_STATUS, "cluster_state_changed", "workflow_progress", "job_started", "job_completed", "job_failed"];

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

  // For the warnings of the dialogs when the runs cannot be read.
  const mayBeBusy = cluster === null || cluster?.status === "active";
  const siblings = useResource(mayBeBusy ? `/api/deployments?cluster_id=${encodeURIComponent(clusterId)}` : null, {
    events: ON_STATUS,
    match: ofCluster,
  });
  const workflows = useResource(deployment ? "/api/workflows" : null, { events: ON_RUNS, match: ofCluster });
  // undefined: being read. null: cannot be read.
  const runList = workflows.data?.workflows || (workflows.error ? null : undefined);
  const runs = runList && runsOf(runList, id);
  const run = runList ? activeRun(runList, clusterId) : undefined;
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
  // The runs are read again, because a dialog says what they were.
  const ask = (action) => {
    workflows.reload();
    setAsking(action);
  };
  const changed = () => {
    resource.reload();
    reload();
  };
  const actions = deployment && (
    <>
      {can.cancel && (
        <Button kind="danger" onClick={() => ask("cancel")}>
          Cancel deployment
        </Button>
      )}
      {can.retrigger && <Button onClick={() => ask("retrigger")}>Retrigger</Button>}
      {can.redeploy && <Button onClick={() => ask("redeploy")}>Redeploy</Button>}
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
  // Only an active cluster takes the new deployment, so only there can another run be in its way.
  const busy = mayBeBusy
    ? busyOn({
        clusterId,
        workflows: runList,
        siblings: siblings.data?.deployments,
        siblingsFailed: Boolean(siblings.error),
      })
    : { block: "", warn: "" };
  const stuck =
    deployment && stuckNote(deployment, { cluster, runs, busy: run, now: Math.max(now, workflows.asOf || 0) });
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
                    ? "There is no deployment with this ID."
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
                runs={runList === null ? null : runs}
                stuck={stuck}
                hasPods={Boolean(pods.data?.pods.length)}
              />
            )}
          </>
        )}
      </Panel>
      {asking === "retrigger" && <RetriggerDialog {...dialog} cluster={cluster} busy={busy} />}
      {asking === "redeploy" && <RedeployDialog {...dialog} cluster={cluster} name={name} busy={busy} />}
      {asking === "cancel" && (
        <CancelDialog
          {...dialog}
          cluster={cluster}
          name={name}
          run={run}
          stalled={deployment.status === "deploying" && Boolean(stuck)}
        />
      )}
    </>
  );
}
