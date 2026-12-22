import { useState } from "preact/hooks";
import { ConfirmDialog, FormPanel, TextArea, TextField } from "../../kit/index.js";
import { apiClient } from "../../lib/api-client.js";
import { Overlay } from "../../shell/Shell.jsx";
import { EXTEND_HOURS, destroyBlocked, destroyQuery, destroyText, extendNote, rehabilitateBlocked, rehabilitateText } from "./rows.js";

/** Sends one change. `error` is the API's own text; the dialog stays open with it. */
function useSend(done) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (request) => {
    setBusy(true);
    setError("");
    try {
      await request();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
      return;
    }
    done();
  };
  return { busy, error, send };
}

const path = (cluster) => `/api/clusters/${encodeURIComponent(cluster.id)}`;

export function SnapshotForm({ cluster, onClose, onDone }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [missing, setMissing] = useState(false);
  const { busy, error, send } = useSend(() => {
    onDone(`Created snapshot ${name.trim()} of ${cluster.slug}.`);
  });
  const profile = cluster.provider_config?.deployment_profile;
  const submit = () => {
    setMissing(!name.trim());
    if (!name.trim()) return;
    send(() =>
      apiClient.post("/api/snapshots", {
        cluster_id: cluster.id,
        name: name.trim(),
        description: description.trim() || null,
      }),
    );
  };
  return (
    <Overlay>
      <FormPanel
        title="Create snapshot"
        intro={`Copies the databases of ${cluster.slug}${profile ? `, profile ${profile}` : ""}. It includes every service that is set up to keep data, and can take several minutes.`}
        submitLabel="Create snapshot"
        busyLabel="Creating"
        busy={busy}
        error={error}
        dirty={Boolean(name || description)}
        onSubmit={submit}
        onClose={onClose}
      >
        <TextField
          label="Name"
          value={name}
          onChange={(value) => {
            setName(value);
            setMissing(false);
          }}
          hint="Such as before-migration."
          error={missing ? "Enter a name." : ""}
          maxLength={100}
          autocomplete="off"
        />
        <TextArea label="Description" optional value={description} onChange={setDescription} maxLength={500} />
      </FormPanel>
    </Overlay>
  );
}

export function DestroyDialog({ cluster, onClose, onDone }) {
  const [snapshot, setSnapshot] = useState(false);
  const blocked = destroyBlocked(cluster);
  const { busy, error, send } = useSend(() =>
    onDone(snapshot ? `Taking a snapshot of ${cluster.slug}, then destroying it.` : `Destroying ${cluster.slug}.`),
  );
  return (
    <Overlay>
      <ConfirmDialog
        title={`Destroy ${cluster.slug}?`}
        text={destroyText(cluster)}
        confirmLabel={snapshot ? "Snapshot, then destroy" : "Destroy cluster"}
        busyLabel="Destroying"
        confirmDisabled={blocked}
        destructive
        busy={busy}
        error={error}
        tick={!blocked && {
          label: "Take a snapshot first",
          detail: "Keeps the databases, so you can restore them. If the snapshot fails, the cluster is still destroyed.",
          checked: snapshot,
          onChange: setSnapshot,
        }}
        onConfirm={() => send(() => apiClient.delete(`${path(cluster)}${destroyQuery(cluster, snapshot)}`))}
        onClose={onClose}
      />
    </Overlay>
  );
}

export function ExtendDialog({ cluster, now, onClose, onDone }) {
  const [hours, setHours] = useState(2);
  const { busy, error, send } = useSend(() => onDone(`Extended the time of ${cluster.slug} by ${hours} h.`));
  return (
    <Overlay>
      <ConfirmDialog
        title={`Extend ${cluster.slug}`}
        text="Seedpod destroys this cluster when its time runs out."
        confirmLabel="Extend time"
        busyLabel="Extending"
        busy={busy}
        error={error}
        choices={{
          label: "Hours to add",
          options: EXTEND_HOURS.map((value) => ({ value, label: `${value} h` })),
          value: hours,
          onChange: setHours,
          note: extendNote(cluster.expires_at, hours, now),
        }}
        onConfirm={() => send(() => apiClient.post(`${path(cluster)}/extend`, { ttl_hours: hours }))}
        onClose={onClose}
      />
    </Overlay>
  );
}

export function RehabilitateDialog({ cluster, now, onClose, onDone }) {
  const { busy, error, send } = useSend(() => onDone(`Rehabilitated ${cluster.slug}.`));
  return (
    <Overlay>
      <ConfirmDialog
        title={`Rehabilitate ${cluster.slug}?`}
        text={rehabilitateText(cluster, Math.max(now, Date.now()))}
        confirmLabel="Rehabilitate"
        busyLabel="Rehabilitating"
        confirmDisabled={rehabilitateBlocked(cluster, Math.max(now, Date.now()))}
        busy={busy}
        error={error}
        onConfirm={() => send(() => apiClient.post(`${path(cluster)}/rehabilitate`))}
        onClose={onClose}
      />
    </Overlay>
  );
}
