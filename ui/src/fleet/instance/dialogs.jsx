import { useRef, useState } from "preact/hooks";
import { ConfirmDialog } from "../../kit/index.js";
import { apiClient } from "../../lib/api-client.js";
import { useNotify } from "../../shell/context.js";
import { Overlay } from "../../shell/Shell.jsx";
import { formatWhen } from "../data.js";
import { useMinute } from "../useMinute.js";
import { renewText, renewal } from "./model.js";

/** Sends one request, however often the button is pressed. A failure stays in the dialog, in the API's words (F4). */
function useSend(request, done) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      done(await request());
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
      sending.current = false;
    }
  };
  return { busy, error, send };
}

export function RenewDialog({ instance, onClose, onDone }) {
  const notify = useNotify();
  const minute = useMinute();
  const { busy, error, send } = useSend(
    () => apiClient.post(`/api/instances/${encodeURIComponent(instance.id)}/renew`),
    (renewed) => {
      onClose();
      onDone();
      notify(`Renewed the lease of ${instance.slug}. It ends at ${formatWhen(renewed.expires_at)}.`);
    },
  );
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
        onConfirm={send}
        onClose={onClose}
      />
    </Overlay>
  );
}

export function DestroyDialog({ instance, onClose, onDone }) {
  const notify = useNotify();
  const { busy, error, send } = useSend(
    () => apiClient.delete(`/api/instances/${encodeURIComponent(instance.id)}`),
    () => {
      onClose();
      onDone();
      notify(`Destroying ${instance.slug}.`);
    },
  );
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
        onConfirm={send}
        onClose={onClose}
      />
    </Overlay>
  );
}
