import { route as go } from "preact-router";
import { ConfirmDialog } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { deleteText } from "./model.js";

export function DeleteDialog({ snapshot, source, links, onClose, reload }) {
  const notify = useNotify();
  const { busy, error, send } = useSend(() => {
    onClose();
    reload();
    go(links.list());
    notify(`Deleted snapshot ${snapshot.name}.`);
  });
  return (
    <Overlay>
      <ConfirmDialog
        title={`Delete ${snapshot.name}?`}
        text={deleteText(snapshot, source)}
        confirmLabel="Delete snapshot"
        busyLabel="Deleting"
        destructive
        busy={busy}
        error={error}
        onConfirm={() => send(() => apiClient.delete(`/api/snapshots/${encodeURIComponent(snapshot.id)}`))}
        onClose={onClose}
      />
    </Overlay>
  );
}
