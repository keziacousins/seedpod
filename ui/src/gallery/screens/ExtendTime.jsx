import { useState } from "preact/hooks";
import { ConfirmDialog } from "../../kit/index.js";
import { Stage, useFakeSubmit } from "./FormPanel.jsx";

const MINUTES_LEFT = 42;
const duration = (m) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`);

export default function ExtendTime() {
  const [open, setOpen] = useState(true);
  const [hours, setHours] = useState(2);
  const [note, setNote] = useState("");
  const send = useFakeSubmit("Cannot extend web-preview: it is being destroyed");
  const after = duration(MINUTES_LEFT + hours * 60);
  const show = () => {
    setHours(2);
    send.reset();
    setOpen(true);
  };
  return (
    <Stage title="web-preview" open={open} onOpen={show} note={note}>
      <ConfirmDialog
        title="Extend web-preview"
        text="Seedpod destroys this cluster when its time runs out."
        confirmLabel="Extend time"
        busyLabel="Extending"
        busy={send.busy}
        error={send.error}
        choices={{
          label: "Hours to add",
          options: [1, 2, 8, 24, 72, 168].map((h) => ({ value: h, label: `${h} h` })),
          value: hours,
          onChange: setHours,
          note: `Time left goes from ${duration(MINUTES_LEFT)} to ${after}.`,
        }}
        onConfirm={() =>
          send.run(() => {
            setOpen(false);
            setNote(`web-preview has ${after} left.`);
          })
        }
        onClose={() => setOpen(false)}
      />
    </Stage>
  );
}
