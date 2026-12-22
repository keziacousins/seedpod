import { useState } from "preact/hooks";
import { CheckField, FormPanel, SelectField, TextArea, TextField } from "../../kit/index.js";
import { permissions } from "../sample.js";
import { Stage, useFakeSubmit } from "./FormPanel.jsx";
import { NewKey } from "./KeyCreated.jsx";

const GROUPS = [
  ["Deployments", ["deployments"]],
  ["Clusters", ["clusters"]],
  ["Instances", ["instances"]],
  ["Secrets", ["secrets"]],
  ["Snapshots", ["snapshots"]],
  ["System", ["config", "workflows", "events", "kubeconfig"]],
].map(([label, areas]) => ({
  label,
  options: Object.entries(permissions)
    .filter(([name]) => areas.includes(name.split(":")[0]))
    .map(([name, detail]) => ({ value: name, label: name, detail })),
}));

const ENVIRONMENTS = [
  { value: "all", label: "All environments" },
  ...["ephemeral", "staging", "production"].map((value) => ({ value, label: value })),
];
const EXPIRY = [
  ["720", "30 days"],
  ["2160", "90 days"],
  ["4380", "6 months"],
  ["8760", "1 year"],
  ["never", "Never"],
].map(([value, label]) => ({ value, label }));

const INITIAL = { name: "", environment: "all", expiry: "2160", note: "", chosen: [] };

export default function CreateKey() {
  const [step, setStep] = useState("form");
  const [values, setValues] = useState(INITIAL);
  const [nameError, setNameError] = useState("");
  const [refused, setRefused] = useState("");
  const send = useFakeSubmit("403: you cannot give a permission that your own key does not have");
  const set = (key) => (value) => {
    setValues({ ...values, [key]: value });
    setRefused("");
    if (key === "name") setNameError("");
  };
  const show = () => {
    setValues(INITIAL);
    setNameError("");
    setRefused("");
    send.reset();
    setStep("form");
  };
  const submit = () => {
    send.reset();
    setNameError(values.name ? "" : "Enter a name.");
    // The server's own rule, so it shows with the API's errors.
    setRefused(values.name && !values.chosen.length ? "Choose at least one permission." : "");
    if (values.name && values.chosen.length) send.run(() => setStep("key"));
  };
  const pick = (options) => (picked) => {
    const others = values.chosen.filter((name) => !options.some((o) => o.value === name));
    set("chosen")([...others, ...picked]);
  };
  return (
    <Stage title="API keys" open={step !== "closed"} onOpen={show}>
      {step === "key" ? (
        <NewKey onDone={() => setStep("closed")} />
      ) : (
        <FormPanel
          title="Create API key"
          submitLabel="Create key"
          busyLabel="Creating"
          wide
          busy={send.busy}
          error={send.error || refused}
          dirty={JSON.stringify(values) !== JSON.stringify(INITIAL)}
          onSubmit={submit}
          onClose={() => setStep("closed")}
        >
          <TextField label="Name" mono placeholder="ci-deploy" value={values.name} onChange={set("name")} error={nameError} />
          <SelectField label="Environment" options={ENVIRONMENTS} value={values.environment} onChange={set("environment")} />
          <SelectField label="Expires after" options={EXPIRY} value={values.expiry} onChange={set("expiry")} />
          <TextArea label="Note" optional rows={2} value={values.note} onChange={set("note")} />
          {GROUPS.map((group, index) => (
            <CheckField
              key={group.label}
              label={group.label}
              mono
              two
              options={group.options}
              value={values.chosen}
              onChange={pick(group.options)}
              hint={
                index === GROUPS.length - 1
                  ? "You cannot change permissions later. To do that, create a new key and revoke this one."
                  : ""
              }
            />
          ))}
        </FormPanel>
      )}
    </Stage>
  );
}
