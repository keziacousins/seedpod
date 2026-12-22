import { useState } from "preact/hooks";
import { FormPanel, RadioField, SelectField, TextArea, TextField } from "../../kit/index.js";
import { Stage, useFakeSubmit } from "./FormPanel.jsx";

const TEMPLATES = [
  { value: "build-worker", label: "build-worker (tart)" },
  { value: "large-memory", label: "large-memory (tart)" },
  { value: "small-cloud", label: "small-cloud (digitalocean, ams3)" },
];
const SIZES = [
  { value: "s", label: "Small", detail: "2 vCPU, 4 GB", aside: "$0.036/h" },
  { value: "m", label: "Medium", detail: "4 vCPU, 8 GB", aside: "$0.071/h" },
  { value: "l", label: "Large", detail: "4 vCPU, 16 GB", aside: "$0.143/h" },
  { value: "x", label: "Extra large", detail: "8 vCPU, 32 GB", disabledReason: "No price set" },
];
const ENVIRONMENTS = ["ephemeral", "staging", "production"].map((value) => ({ value, label: value }));
const TAKEN = ["build-1", "build-2", "data-dev", "scratch", "dev-stack", "staging"];
const INITIAL = { name: "", template: "build-worker", size: "m", environment: "ephemeral", lease: "8", key: "" };

function check({ name, lease, key }) {
  const errors = {};
  if (!name) errors.name = "Enter a name.";
  else if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name)) errors.name = "Use lower case letters, numbers and hyphens.";
  if (!(Number(lease) >= 1 && Number(lease) <= 24)) errors.lease = "Enter a number from 1 to 24.";
  if (!key.trim()) errors.key = "Paste a public key. Without it you cannot sign in to the machine.";
  return errors;
}

export default function CreateInstance() {
  const [open, setOpen] = useState(true);
  const [values, setValues] = useState(INITIAL);
  const [errors, setErrors] = useState({});
  const [note, setNote] = useState("");
  const send = useFakeSubmit("No tart host has room for 8192 MB of memory");
  const set = (key) => (value) => {
    setValues({ ...values, [key]: value });
    setErrors({ ...errors, [key]: "" });
  };
  const show = () => {
    setValues(INITIAL);
    setErrors({});
    send.reset();
    setOpen(true);
  };
  const submit = () => {
    const found = check(values);
    if (!found.name && TAKEN.includes(values.name)) {
      found.name = `There is already an instance or cluster called ${values.name}. Choose another name.`;
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    send.run(() => {
      setOpen(false);
      setNote(`Creating ${values.name}.`);
    });
  };
  return (
    <Stage title="Fleet" open={open} onOpen={show} note={note}>
      <FormPanel
        title="Create instance"
        submitLabel="Create instance"
        busyLabel="Creating"
        busy={send.busy}
        error={send.error}
        dirty={Object.keys(INITIAL).some((key) => values[key] !== INITIAL[key])}
        onSubmit={submit}
        onClose={() => setOpen(false)}
      >
        <TextField label="Name" mono placeholder="build-3" value={values.name} onChange={set("name")} error={errors.name} />
        <SelectField label="Template" options={TEMPLATES} value={values.template} onChange={set("template")} />
        <RadioField label="Size" options={SIZES} value={values.size} onChange={set("size")} />
        <SelectField label="Environment" options={ENVIRONMENTS} value={values.environment} onChange={set("environment")} />
        <TextField
          label="Lease, in hours"
          type="number"
          min="1"
          max="24"
          value={values.lease}
          onChange={set("lease")}
          error={errors.lease}
          hint="You can renew it. This template allows 24 hours in all."
        />
        <TextArea
          label="SSH public key"
          mono
          placeholder="ssh-ed25519 AAAA..."
          value={values.key}
          onChange={set("key")}
          error={errors.key}
        />
      </FormPanel>
    </Stage>
  );
}
