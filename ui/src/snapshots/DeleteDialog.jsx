import { route as go } from "preact-router";
import { ConfirmDialog } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { sentence } from "../lib/format.js";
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
  // With no reason from the server, it may have deleted the snapshot all the same: the list says.
  const remove = () =>
    apiClient.delete(`/api/snapshots/${encodeURIComponent(snapshot.id)}`).catch((failure) => {
      if (failure.status && failure.status < 500) throw failure;
      reload();
      throw new Error(`${sentence(failure.message)} The snapshot may have been deleted. Check the list before you try again.`);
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
        onConfirm={() => send(remove)}
        onClose={onClose}
      />
    </Overlay>
  );
}
