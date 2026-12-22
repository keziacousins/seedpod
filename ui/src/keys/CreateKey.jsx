import { useLayoutEffect, useState } from "preact/hooks";
import { Banner, Button, CheckField, FormPanel, SelectField, TextArea, TextField } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { environmentLabel } from "../lib/environments.js";
import { sentence } from "../lib/format.js";
import { useResource } from "../lib/useResource.js";
import { useSend } from "../lib/useSend.js";
import { Overlay } from "../shell/Shell.jsx";
import {
  EXPIRIES,
  MAYBE_MADE,
  coveredBy,
  createBody,
  createErrors,
  describePermission,
  powerText,
  unavailable,
  unsure,
} from "./model.js";

const EMPTY = { username: "", environment: "all", expires: "8760", description: "", permissions: [] };

export function CreateKey({ keys, onBusy, onClose, onUnsure, onDone }) {
  const catalog = useResource("/api/permissions");
  const environments = useResource("/api/environments");
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const { busy, error, send } = useSend(onDone);
  // The page is held while the key is on its way, and no longer than this form lives.
  useLayoutEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy]);

  const set = (part) => {
    setForm({ ...form, ...part });
    setErrors({});
  };
  const { environment, permissions } = form;
  const sent = createBody(form);
  const power = powerText(sent.permissions, environment);
  const taken = keys?.some((key) => key.is_active && key.username === form.username.trim());

  const submit = () => {
    const next = createErrors(sent);
    setErrors(next);
    if (!Object.values(next).some(Boolean)) send(create);
  };
  const create = async () => {
    try {
      return await apiClient.post("/api/keys", sent);
    } catch (failure) {
      if (!unsure(failure)) throw failure;
      onUnsure();
      throw new Error(MAYBE_MADE);
    }
  };
  const choose = (category, chosen) =>
    set({ permissions: [...permissions.filter((name) => !category.includes(name)), ...chosen] });

  return (
    <Overlay>
      <FormPanel
        wide
        title="Create API key"
        submitLabel="Create key"
        busyLabel="Creating"
        submitDisabled={!catalog.data}
        busy={busy}
        error={error}
        dirty={JSON.stringify(form) !== JSON.stringify(EMPTY)}
        onSubmit={submit}
        onClose={onClose}
      >
        <TextField
          label="Name"
          mono
          autocomplete="off"
          value={form.username}
          onChange={(username) => set({ username })}
          error={errors.username}
          hint={taken ? "Another key has this name." : undefined}
        />
        <SelectField
          label="Environment"
          value={environment}
          onChange={(value) => set({ environment: value })}
          hint={
            environments.error && !environments.data
              ? `The list of environments could not be read: ${sentence(environments.error.message)}`
              : "A key for one environment cannot touch the others, or manage keys."
          }
          options={[
            { value: "all", label: "All environments" },
            ...(environments.data?.environments || []).map((env) => ({ value: env.name, label: environmentLabel(env) })),
          ]}
        />
        <SelectField label="Expires after" value={form.expires} onChange={(expires) => set({ expires })} options={EXPIRIES} />
        <TextArea label="Note" optional value={form.description} onChange={(description) => set({ description })} />
        <p class="sp-intro">Permissions cannot be changed after the key is made.</p>
        {catalog.error && !catalog.data && (
          <Banner
            title="Could not load the permissions"
            text={catalog.error.message}
            action={<Button onClick={catalog.reload}>Try again</Button>}
          />
        )}
        {power && (
          <div class="sp-stay">
            <Banner tone="warn" title="A powerful key" text={power} />
          </div>
        )}
        {Object.entries(catalog.data?.categories || {}).map(([title, names], index) => (
          <CheckField
            key={title}
            label={title}
            two
            mono
            value={names.filter((name) => sent.permissions.includes(name))}
            onChange={(chosen) => choose(names, chosen)}
            error={index === 0 ? errors.permissions : undefined}
            options={names.map((name) => ({
              value: name,
              label: name,
              detail: describePermission(name, catalog.data.permissions, environment),
              aside: coveredBy(name, sent.permissions) ? `covered by ${coveredBy(name, sent.permissions)}` : undefined,
              disabledReason: unavailable(name, environment) || undefined,
            }))}
          />
        ))}
      </FormPanel>
    </Overlay>
  );
}
