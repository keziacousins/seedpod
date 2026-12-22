import { useState } from "preact/hooks";
import { ShownOnce } from "../../kit/index.js";
import { Stage } from "./FormPanel.jsx";

export function NewKey({ onDone }) {
  return (
    <ShownOnce
      title="Copy your new key"
      intro="This is the only time Seedpod shows it. If you lose it, revoke the key and create another."
      label="API key"
      value="seedpod_all_EXAMPLE-ONLY-not-a-real-key-0000"
      doneLabel="I have copied it"
      onDone={onDone}
    />
  );
}

export default function KeyCreated() {
  const [open, setOpen] = useState(true);
  return (
    <Stage title="API keys" open={open} onOpen={() => setOpen(true)}>
      <NewKey onDone={() => setOpen(false)} />
    </Stage>
  );
}
