import { useState } from "preact/hooks";
import { ConfirmDialog } from "../../kit/index.js";
import { Stage, useFakeSubmit } from "./FormPanel.jsx";

export default function DestroyCluster() {
  const [open, setOpen] = useState(true);
  const [snapshot, setSnapshot] = useState(false);
  const [note, setNote] = useState("");
  const send = useFakeSubmit("Cannot destroy dev-stack: a deployment to it is in progress (4c1e9a77)");
  const show = () => {
    setSnapshot(false);
    send.reset();
    setOpen(true);
  };
  return (
    <Stage title="dev-stack" open={open} onOpen={show} note={note}>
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
          detail: "Keeps the databases, so you can restore them into another cluster.",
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
