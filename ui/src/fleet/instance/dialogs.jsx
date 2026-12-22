import { ConfirmDialog } from "../../kit/index.js";
import { apiClient } from "../../lib/api-client.js";
import { useNotify } from "../../shell/context.js";
import { Overlay } from "../../shell/Shell.jsx";
import { formatWhen } from "../../lib/format.js";
import { useSend } from "../../lib/useSend.js";
import { useMinute } from "../../lib/useMinute.js";
import { renewText, renewal } from "./model.js";

export function RenewDialog({ instance, onClose, onDone }) {
  const notify = useNotify();
  const minute = useMinute();
  const { busy, error, send } = useSend((renewed) => {
    onClose();
    onDone();
    notify(`Renewed the lease of ${instance.slug}. It ends at ${formatWhen(renewed.expires_at)}.`);
  });
  const at = Math.max(minute, Date.now());
  return (
    <Overlay>
      <ConfirmDialog
        title={`Renew the lease of ${instance.slug}?`}
        text={renewText(instance, at)}
        confirmLabel="Renew lease"
        busyLabel="Renewing"
        confirmDisabled={["over", "nothing"].includes(renewal(instance, at).kind)}
        busy={busy}
        error={error}
        onConfirm={() => send(() => apiClient.post(`/api/instances/${encodeURIComponent(instance.id)}/renew`))}
        onClose={onClose}
      />
    </Overlay>
  );
}

export function DestroyDialog({ instance, onClose, onDone }) {
  const notify = useNotify();
  const { busy, error, send } = useSend(() => {
    onClose();
    onDone();
    notify(`Destroying ${instance.slug}.`);
  });
  return (
    <Overlay>
      <ConfirmDialog
        title={`Destroy ${instance.slug}?`}
        text="This deletes the machine and everything on it that is not saved somewhere else. You cannot undo it."
        confirmLabel="Destroy instance"
        busyLabel="Destroying"
        busy={busy}
        error={error}
        destructive
        onConfirm={() => send(() => apiClient.delete(`/api/instances/${encodeURIComponent(instance.id)}`))}
        onClose={onClose}
      />
    </Overlay>
  );
}
