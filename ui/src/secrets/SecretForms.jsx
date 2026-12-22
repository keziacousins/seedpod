import { useState } from "preact/hooks";
import { ConfirmDialog, FormPanel, SelectField, TextArea, TextField } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { environmentLabel } from "../lib/environments.js";
import { sentence } from "../lib/format.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { changeText, deleteText, nameError } from "./model.js";

const put = (environment, key_name, value) => apiClient.post("/api/secrets", { environment, key_name, value });

const ValueField = (props) => (
  <TextArea label="Value" mono rows={5} autocomplete="off" spellcheck={false} {...props} />
);

/**
 * Add a secret. The server replaces a secret of the same name without a word, so the list is read first. When it cannot
 * be read, that is said, and only a second press sends.
 */
export function AddSecret({ environment, environments, onClose, onDone }) {
  const [form, setForm] = useState({ environment: environment || "", name: "", value: "" });
  const [errors, setErrors] = useState({});
  const [unchecked, setUnchecked] = useState("");
  const { busy, error, send } = useSend((name) => onDone(name, form.environment));
  const set = (part) => {
    setForm({ ...form, ...part });
    setErrors({});
    if (!("value" in part)) setUnchecked("");
  };
  const names = environments?.map((env) => env.name) || [];
  const where = form.environment;

  const submit = () => {
    const name = form.name.trim();
    const next = {
      environment: where ? "" : "Name the environment.",
      name: nameError(name),
      value: form.value ? "" : "Give a value.",
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    send(async () => {
      if (!unchecked) {
        let rows;
        try {
          rows = (await apiClient.get(`/api/secrets?environment=${encodeURIComponent(where)}`)).secrets;
        } catch (failure) {
          setUnchecked(failure.message);
          throw new Error(
            `Could not check whether the name is taken: ${sentence(failure.message)} Adding replaces a secret of the same name. Press Add anyway to go on.`,
          );
        }
        if (rows.some((row) => row.key_name === name)) {
          setErrors({ name: `${where} has a secret with this name. Open it and use Change value.` });
          throw new Error("Nothing was added.");
        }
      }
      await put(where, name, form.value);
      return name;
    });
  };

  return (
    <Overlay>
      <FormPanel
        title="Add secret"
        intro="Deployments and instances that start after this can use it."
        submitLabel={unchecked ? "Add anyway" : "Add secret"}
        busyLabel="Adding"
        busy={busy}
        error={error}
        dirty={Boolean(form.name || form.value)}
        onSubmit={submit}
        onClose={onClose}
      >
        {names.length ? (
          <SelectField
            label="Environment"
            value={where}
            onChange={(value) => set({ environment: value })}
            error={errors.environment}
            options={[
              ...(names.includes(where) ? [] : [{ value: where, label: where || "Choose one" }]),
              ...environments.map((env) => ({ value: env.name, label: environmentLabel(env) })),
            ]}
          />
        ) : (
          <TextField
            label="Environment"
            value={where}
            onChange={(value) => set({ environment: value })}
            error={errors.environment}
            hint="The list of environments could not be read."
          />
        )}
        <TextField
          label="Name"
          mono
          autocomplete="off"
          spellcheck={false}
          value={form.name}
          onChange={(name) => set({ name })}
          error={errors.name}
        />
        <ValueField value={form.value} onChange={(value) => set({ value })} error={errors.value} />
      </FormPanel>
    </Overlay>
  );
}

/** The new value. The old one is not read for it: that would be a reveal nobody asked for. */
export function ChangeValue({ environment, name, onClose, onDone }) {
  const notify = useNotify();
  const [value, setValue] = useState("");
  const [missing, setMissing] = useState("");
  const { busy, error, send } = useSend(() => {
    onClose();
    onDone();
    notify(`Changed the value of ${name}.`);
  });
  return (
    <Overlay>
      <FormPanel
        title={`Change value of ${name}`}
        intro={changeText(environment)}
        submitLabel="Change value"
        busyLabel="Changing"
        busy={busy}
        error={error}
        dirty={Boolean(value)}
        onSubmit={() => {
          if (!value) setMissing("Give a value.");
          else send(() => put(environment, name, value));
        }}
        onClose={onClose}
      >
        <ValueField
          value={value}
          onChange={(next) => {
            setValue(next);
            setMissing("");
          }}
          error={missing}
        />
      </FormPanel>
    </Overlay>
  );
}

export function DeleteSecret({ environment, name, onClose, onDone }) {
  const notify = useNotify();
  const { busy, error, send } = useSend(() => {
    onClose();
    onDone();
    notify(`Deleted ${name}.`);
  });
  return (
    <Overlay>
      <ConfirmDialog
        title={`Delete ${name}?`}
        text={deleteText(environment)}
        confirmLabel="Delete secret"
        busyLabel="Deleting"
        destructive
        busy={busy}
        error={error}
        onConfirm={() =>
          send(() => apiClient.delete(`/api/secrets/${encodeURIComponent(environment)}/${encodeURIComponent(name)}`))
        }
        onClose={onClose}
      />
    </Overlay>
  );
}
