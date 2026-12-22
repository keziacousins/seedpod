import { useState } from "preact/hooks";
import { ConfirmDialog, FormPanel, TextArea, TextField } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { formatWhen } from "../lib/format.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { NO_WAY_BACK, expiryError, isExpired, keyName, revokeText, updateBody } from "./model.js";

/** A key that was your own is refused now. Loading the app again then shows the login. */
async function leaveIfLoggedOut() {
  try {
    await apiClient.get("/api/keys");
  } catch (failure) {
    if (failure.status === 401) window.location.reload();
  }
}

export function RevokeKey({ record, standing, onClose, onDone }) {
  const notify = useNotify();
  const [sure, setSure] = useState(false);
  const { busy, error, send } = useSend(() => {
    onClose();
    notify(`Revoked the key ${keyName(record)}.`);
    if (standing === "not") onDone();
    else leaveIfLoggedOut().then(onDone);
  });
  const last = standing === "only";
  return (
    <Overlay>
      <ConfirmDialog
        title={`Revoke ${keyName(record)}?`}
        text={revokeText(record, standing)}
        tick={last ? { label: "Lock everybody out of key management", checked: sure, onChange: setSure } : undefined}
        confirmLabel="Revoke key"
        busyLabel="Revoking"
        confirmDisabled={last && !sure}
        destructive
        busy={busy}
        error={error}
        onConfirm={() => send(() => apiClient.delete(`/api/keys/${record.id}`))}
        onClose={onClose}
      />
    </Overlay>
  );
}

/** The note and the expiry: all that the server lets anyone change. */
export function EditKey({ record, standing, onClose, onDone }) {
  const notify = useNotify();
  const [form, setForm] = useState({ description: record.description || "", when: "" });
  const [late, setLate] = useState("");
  const { busy, error, send } = useSend(() => {
    onClose();
    onDone();
    notify(`Saved the changes to ${keyName(record)}.`);
  });
  const body = form.when && Number.isNaN(new Date(form.when).getTime()) ? {} : updateBody(record, form);
  const unchanged = !Object.keys(body).length;
  const set = (part) => {
    setForm({ ...form, ...part });
    setLate("");
  };

  const now = record.expires_at ? formatWhen(record.expires_at) : "never";
  const hint = [
    record.expires_at
      ? `It expires ${now}. Leave this empty to keep that. An expiry can be moved, but not removed.`
      : "It does not expire. Once set, an expiry can be moved, but not removed.",
    isExpired(record, Date.now()) && "A later time makes this expired key work again.",
    standing === "only" && `This is the only key that can manage keys: when it expires, nobody can create keys. ${NO_WAY_BACK}`,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Overlay>
      <FormPanel
        title={`Edit ${keyName(record)}`}
        submitLabel="Save changes"
        busyLabel="Saving"
        submitDisabled={unchanged}
        busy={busy}
        error={error}
        dirty={!unchanged || Boolean(form.when)}
        onSubmit={() => {
          const problem = expiryError(form.when, Date.now());
          setLate(problem);
          if (!problem) send(() => apiClient.patch(`/api/keys/${record.id}`, body));
        }}
        onClose={onClose}
      >
        <TextArea label="Note" optional value={form.description} onChange={(description) => set({ description })} />
        <TextField
          label="New expiry"
          optional
          type="datetime-local"
          value={form.when}
          onChange={(when) => set({ when })}
          error={late}
          hint={hint}
        />
      </FormPanel>
    </Overlay>
  );
}
