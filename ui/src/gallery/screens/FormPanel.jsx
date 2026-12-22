/**
 * The form panel with one of each field. The other form and dialog screens take `Stage` and `useFakeSubmit` from here.
 * `?fail=1` makes every submit fail.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, FormPanel, RadioField, SelectField, TextField, TickField } from "../../kit/index.js";

/** What is behind the scrim: an empty page with the button that opens the form or dialog again. */
export function Stage({ title, open, onOpen, note, children }) {
  return (
    <>
      <main class="sp-gallery">
        <section>
          <h1 class="sp-title">{title}</h1>
          <div class="sp-gallery-wrap">
            <Button onClick={onOpen}>Open</Button>
          </div>
          <p role="status">{note}</p>
        </section>
      </main>
      {open && children}
    </>
  );
}

/** A request that takes 600 ms and then works, or fails with the given text. */
export function useFakeSubmit(failure) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = (onDone) => {
    setBusy(true);
    setError("");
    timer.current = setTimeout(() => {
      setBusy(false);
      if (new URLSearchParams(location.search).has("fail")) setError(failure);
      else onDone();
    }, 600);
  };
  const reset = () => setError("");
  return { busy, error, run, reset };
}

const INITIAL = { text: "build-3", spaced: "build 3", env: "dev", size: "m", tick: true };

export default function FormPanelScreen() {
  const [open, setOpen] = useState(true);
  const [values, setValues] = useState(INITIAL);
  const [note, setNote] = useState("");
  const send = useFakeSubmit("409: a cluster called build-3 already exists");
  const set = (key) => (value) => setValues({ ...values, [key]: value });
  const show = () => {
    setValues(INITIAL);
    send.reset();
    setOpen(true);
  };
  const submit = () => {
    if (values.spaced.includes(" ")) return;
    send.run(() => {
      setOpen(false);
      setNote("Saved.");
    });
  };
  return (
    <Stage title="Form panel" open={open} onOpen={show} note={note}>
      <FormPanel
        title="Form panel"
        submitLabel="Save"
        busyLabel="Saving"
        busy={send.busy}
        error={send.error}
        dirty={Object.keys(INITIAL).some((key) => values[key] !== INITIAL[key])}
        onSubmit={submit}
        onClose={() => setOpen(false)}
      >
        <TextField label="Text" mono value={values.text} onChange={set("text")} hint="Lower case letters, numbers and hyphens." />
        <TextField
          label="Text with an error"
          mono
          value={values.spaced}
          onChange={set("spaced")}
          error={values.spaced.includes(" ") ? "Remove the space." : ""}
        />
        <SelectField
          label="Select"
          value={values.env}
          onChange={set("env")}
          options={[
            { value: "dev", label: "dev" },
            { value: "staging", label: "staging" },
            { value: "production", label: "production", disabledReason: "your key does not allow it" },
          ]}
        />
        <RadioField
          label="One of a few, with detail"
          value={values.size}
          onChange={set("size")}
          hint="An option you cannot choose stays visible with its reason."
          options={[
            { value: "s", label: "Small", detail: "2 vCPU, 4 GB", aside: "$0.036/h" },
            { value: "m", label: "Medium", detail: "4 vCPU, 8 GB", aside: "$0.071/h" },
            { value: "l", label: "Large", detail: "8 vCPU, 16 GB", disabledReason: "No price set" },
          ]}
        />
        <TickField label="One tick box" value={values.tick} onChange={set("tick")} hint="Turning this on can show more fields below it." />
      </FormPanel>
    </Stage>
  );
}
