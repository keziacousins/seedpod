import { route as go } from "preact-router";
import { ConfirmDialog } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { deleteText } from "./model.js";

export function DeleteDialog({ preset, links, onClose, onDone }) {
  const notify = useNotify();
  const { busy, error, send } = useSend(() => {
    onClose();
    go(links.list());
    onDone();
    notify(`Deleted preset ${preset.name}.`);
  });
  return (
    <ConfirmDialog
      title={`Delete ${preset.name}?`}
      text={deleteText(preset)}
      confirmLabel="Delete preset"
      busyLabel="Deleting"
      destructive
      busy={busy}
      error={error}
      onConfirm={() => send(() => apiClient.delete(`/api/presets/${encodeURIComponent(preset.id)}`))}
      onClose={onClose}
    />
  );
}
