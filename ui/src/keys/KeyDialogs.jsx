import { useState } from "preact/hooks";
import { ConfirmDialog, FormPanel, TextArea, TextField } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { formatWhen } from "../lib/format.js";
import { useMounted } from "../lib/useMounted.js";
import { useSend } from "../lib/useSend.js";
import { useNotify } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { expiryError, failureText, isExpired, keyName, revokeText, unsure, updateBody } from "./model.js";

/** A key that was your own is refused now. Loading the app again then shows the login. */
async function leaveIfLoggedOut() {
  try {
    await apiClient.get("/api/keys");
  } catch (failure) {
    if (failure.status === 401) window.location.reload();
  }
}

/**
 * One change to a key. A failure is shown in the form or dialog; if that is gone by then, it is a notice. After no answer
 * the key is read again, since it may have been changed.
 */
function useChange(request, words, onUnsure) {
  const notify = useNotify();
  const mounted = useMounted();
  return async () => {
    try {
      return await request();
    } catch (failure) {
      const text = failureText(failure, words);
      if (unsure(failure)) onUnsure();
      if (!mounted.current) notify(text);
      throw unsure(failure) ? new Error(text) : failure;
    }
  };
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
  const revoke = useChange(
    () => apiClient.delete(`/api/keys/${record.id}`),
    { failed: `Could not revoke the key ${keyName(record)}`, maybe: `The key ${keyName(record)} may have been revoked.` },
    () => (standing === "not" ? onDone() : leaveIfLoggedOut().then(onDone)),
  );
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
        onConfirm={() => send(revoke)}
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
  // A half-typed date has the value "": it counts as a change, and it is not sent.
  const [half, setHalf] = useState(false);
  const read = (event) => setHalf(event.currentTarget.validity.badInput);
  const unchanged = !Object.keys(body).length && !half;
  const save = useChange(
    () => apiClient.patch(`/api/keys/${record.id}`, body),
    { failed: `Could not save the changes to ${keyName(record)}`, maybe: `The changes to ${keyName(record)} may have been saved.` },
    onDone,
  );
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
    standing === "only" && "This is the only key that can manage keys: when it expires, nobody can create keys.",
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
          const problem = half ? "Give a date and a time." : expiryError(form.when, Date.now());
          setLate(problem);
          if (!problem) send(save);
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
          // A half-typed date gives no input event, as its value stays "".
          onKeyUp={read}
          onBlur={read}
          error={late}
          hint={hint}
        />
      </FormPanel>
    </Overlay>
  );
}
