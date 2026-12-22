import { route as go } from "preact-router";
import { ConfirmDialog } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { sentence } from "../lib/format.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { actionsFor, cancelText, redeployText, retriggerText, shortId } from "./model.js";

const post = (deployment, action) =>
  apiClient.post(`/api/deployments/${encodeURIComponent(deployment.deployment_id)}/${action}`);

/**
 * The answer to a retrigger can say that nothing was made: no rule matched, or an image was not found. The ID
 * in it then belongs to no deployment, so this is shown in the dialog instead.
 */
async function retrigger(deployment) {
  const result = await post(deployment, "retrigger");
  if (result.status === "no_action") throw new Error(`Nothing was started. ${result.message}`);
  if (result.status === "manifest_resolution_failed" && !result.cluster_id) {
    throw new Error(`Nothing was started. ${sentence(result.message)}`);
  }
  return result;
}

export function RetriggerDialog({ deployment, cluster, busy: other, links, onClose, onDone }) {
  const notify = useNotify();
  const { busy, error, send } = useSend((result) => {
    const id = result.new_deployment_id;
    const rejected = result.status === "manifest_resolution_failed";
    onDone();
    go(links.deployment(id));
    notify(rejected ? `The new deployment ${shortId(id)} was rejected.` : `Started deployment ${shortId(id)}.`);
  });
  return (
    <Overlay>
      <ConfirmDialog
        title={`Retrigger ${shortId(deployment.deployment_id)}?`}
        text={retriggerText(deployment.audit_history?.[0], cluster, other)}
        confirmLabel="Retrigger"
        busyLabel="Retriggering"
        confirmDisabled={Boolean(other.block)}
        busy={busy}
        error={error}
        onConfirm={() => send(() => retrigger(deployment))}
        onClose={onClose}
      />
    </Overlay>
  );
}

export function RedeployDialog({ deployment, cluster, name, busy: other, links, onClose, onDone }) {
  const notify = useNotify();
  const { busy, error, send } = useSend((result) => {
    onDone();
    go(links.deployment(result.deployment_id));
    notify(`Started deployment ${shortId(result.deployment_id)}.`);
  });
  const gone = !actionsFor(deployment, cluster).redeploy;
  return (
    <Overlay>
      <ConfirmDialog
        title={`Redeploy ${shortId(deployment.deployment_id)}?`}
        text={gone ? `Cluster ${name} is not active any more, so this cannot be redeployed.` : redeployText(cluster, name, other)}
        confirmLabel="Redeploy"
        busyLabel="Redeploying"
        confirmDisabled={gone || Boolean(other.block)}
        busy={busy}
        error={error}
        onConfirm={() => send(() => post(deployment, "redeploy"))}
        onClose={onClose}
      />
    </Overlay>
  );
}

export function CancelDialog({ deployment, cluster, name, run, stalled, onClose, onDone }) {
  const notify = useNotify();
  const id = shortId(deployment.deployment_id);
  const { busy, error, send } = useSend(() => {
    onClose();
    onDone();
    notify(`Cancelled deployment ${id}.`);
  });
  return (
    <Overlay>
      <ConfirmDialog
        title={`Cancel deployment ${id}?`}
        text={cancelText(deployment, { cluster, name, run, stalled })}
        confirmLabel="Cancel deployment"
        cancelLabel="Keep deployment"
        busyLabel="Cancelling"
        confirmDisabled={!actionsFor(deployment).cancel}
        destructive
        busy={busy}
        error={error}
        onConfirm={() => send(() => post(deployment, "cancel"))}
        onClose={onClose}
      />
    </Overlay>
  );
}
