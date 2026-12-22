import { route as go } from "preact-router";
import { useEffect, useState } from "preact/hooks";
import { FormPanel, RadioField, SelectField, TextArea, TextField } from "../../kit/index.js";
import { apiClient } from "../../lib/api-client.js";
import { useNotify } from "../../shell/context.js";
import { useResource } from "../useResource.js";
import { checkForm, createBody, formValues, gib, hoursText, isDirty, price, templateProblem } from "./model.js";
import { useSlow } from "./useSlow.js";

const UNCHANGED = { template: null, size: null, environment: null, lease: null, name: "", key: "" };
const NONE = [];

const templateLabel = ({ name, provider, region }) => `${name} (${region ? `${provider}, ${region}` : provider})`;

/** Why there is no form to fill in, or null when there is one. */
function obstacle(templates, environments) {
  const error = templates.error && !templates.data ? templates.error : environments.error && !environments.data ? environments.error : null;
  if (error) {
    const intro =
      error.status === 403
        ? "This key is not allowed to create instances."
        : "The form could not be loaded.";
    return { intro, error: error.message, retry: error.status !== 403 };
  }
  if (templates.data && !templates.data.templates.length) {
    return { intro: "There are no templates, so an instance cannot be created. Templates are set up on the server." };
  }
  return null;
}

/** The form for a new instance (F1). Mount it to open it. */
export function CreateInstance({ onClose, links, reload }) {
  const notify = useNotify();
  const templates = useResource("/api/instance-templates");
  const environmentList = useResource("/api/environments");
  const [choices, setChoices] = useState(UNCHANGED);
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState("");
  const [busy, setBusy] = useState(false);

  const all = templates.data?.templates || NONE;
  const environments = environmentList.data?.environments || null;
  const ready = Boolean(all.length && environments);
  const stop = obstacle(templates, environmentList);
  const slow = useSlow(!ready && !stop);

  // The fields come after the layer has opened, so focus is still on the form itself: move it to the first one (K3).
  useEffect(() => {
    const at = document.activeElement;
    if (ready && at?.matches('[role="dialog"]')) at.querySelector("input")?.focus({ preventScroll: true });
  }, [ready]);

  if (stop || !ready) {
    // Nothing to send: the filled button tries again, or closes.
    const retry = () => Promise.all([templates.reload(), environmentList.reload()]);
    return (
      <FormPanel
        title="Create instance"
        intro={stop ? stop.intro : slow && "Loading"}
        error={stop?.error}
        submitLabel={!stop ? "Create instance" : stop.retry ? "Try again" : "Close"}
        onSubmit={!stop ? () => {} : stop.retry ? retry : onClose}
        onClose={onClose}
      />
    );
  }

  const values = formValues(choices, all, environments);
  const template = all.find((t) => t.name === values.template);
  const set = (field) => (value) => {
    // Another template has its own sizes and lease.
    const reset = field === "template" && { size: null, lease: null };
    setChoices((old) => ({ ...old, ...reset, [field]: value }));
    setErrors((old) => (reset ? {} : { ...old, [field]: undefined }));
  };

  const submit = async () => {
    const found = checkForm(values, template);
    setErrors(found);
    setApiError("");
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const made = await apiClient.post("/api/instances", createBody(values, choices, template));
      reload();
      go(links.instance(made.slug));
      onClose();
      notify(`Creating ${made.slug}.`);
    } catch (error) {
      setBusy(false);
      setApiError(error.message);
      // The only conflict of a create is the name.
      if (error.status === 409) setErrors({ name: `The name ${values.name} is taken. Choose another name.` });
    }
  };

  const fixed = template.environment;
  const chosenEnvironment = environments.find((env) => env.name === values.environment);
  const environmentOptions = environments.map((env) => ({
    value: env.name,
    label: env.name,
    disabledReason: fixed && env.name !== fixed ? `the template is for ${fixed}` : undefined,
  }));
  if (fixed && !chosenEnvironment) environmentOptions.push({ value: fixed, label: fixed });
  const lifetime = hoursText(template.max_lifetime_seconds);

  return (
    <FormPanel
      title="Create instance"
      submitLabel="Create instance"
      busyLabel="Creating"
      busy={busy}
      error={apiError}
      dirty={isDirty(choices, all, environments)}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField label="Name" mono placeholder="build-3" autocomplete="off" spellcheck={false} value={values.name} onChange={set("name")} error={errors.name} />
      <SelectField
        label="Template"
        value={values.template}
        onChange={set("template")}
        hint={template.description}
        options={all.map((t) => ({ value: t.name, label: templateLabel(t), disabledReason: templateProblem(t, environments) }))}
      />
      <RadioField
        label="Size"
        value={values.size}
        onChange={set("size")}
        error={errors.size}
        options={template.sizes.map((size) => ({
          value: size.name,
          label: size.name,
          detail: `${size.vcpu} vCPU, ${gib(size.memory_mb)}`,
          aside: price(size.hourly_price),
          disabledReason: price(size.hourly_price) ? undefined : "No price set",
        }))}
      />
      <SelectField
        label="Environment"
        value={values.environment}
        onChange={set("environment")}
        options={environmentOptions}
        hint={chosenEnvironment?.key_class === "PROD" ? "A protected environment: it uses the production keys." : undefined}
      />
      <TextField
        label="Lease, in hours"
        type="number"
        min="0"
        step="any"
        max={lifetime}
        value={values.lease}
        onChange={set("lease")}
        error={errors.lease}
        hint={`You can renew it. This template allows ${lifetime} hours in all.`}
      />
      <TextArea label="SSH public key" mono placeholder="ssh-ed25519 AAAA..." spellcheck={false} value={values.key} onChange={set("key")} error={errors.key} />
    </FormPanel>
  );
}
