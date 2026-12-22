import { useState } from "preact/hooks";
import { ConfirmDialog } from "../../kit/index.js";
import { Stage, useFakeSubmit } from "./FormPanel.jsx";

export default function ConfirmDialogScreen() {
  const [open, setOpen] = useState(true);
  const [snapshot, setSnapshot] = useState(false);
  const [note, setNote] = useState("");
  const send = useFakeSubmit("409: dev-stack has a deployment in progress");
  const show = () => {
    setSnapshot(false);
    send.reset();
    setOpen(true);
  };
  return (
    <Stage title="Confirm dialog" open={open} onOpen={show} note={note}>
      <ConfirmDialog
        title="Destroy dev-stack?"
        text="This deletes the cluster, its 3 nodes and all their data. You cannot undo it."
        confirmLabel={snapshot ? "Snapshot, then destroy" : "Destroy cluster"}
        busyLabel="Destroying"
        busy={send.busy}
        error={send.error}
        destructive
        tick={{
          label: "Take a snapshot first",
          detail: "Keeps the databases so you can restore them later.",
          checked: snapshot,
          onChange: setSnapshot,
        }}
        onConfirm={() =>
          send.run(() => {
            setOpen(false);
            setNote("Destroying dev-stack.");
          })
        }
        onClose={() => setOpen(false)}
      />
    </Stage>
  );
}
