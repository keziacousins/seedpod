import { useEffect, useRef, useState } from "preact/hooks";
import { FormPanel, SelectField, TextArea, TextField, useSlow } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { sentence } from "../lib/format.js";
import { useNotify } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { obstacle } from "./clusters.js";
import { clusterOptions } from "./model.js";
import { useMounted } from "../lib/useMounted.js";

const intro = (cluster) =>
  `Copies the databases of ${cluster}. It includes every service that is set up to keep data, and can take several minutes.`;
const NONE = { data: null, error: null };

/**
 * The form for a new snapshot (F1), for the Snapshots page and the cluster panel. Mount it to open it. The server
 * answers when the snapshot is finished.
 *
 * Give `cluster` when it is fixed, else `clusters` (the resource) to choose from. `onCreated(snapshot)` is called only if
 * the form is still there, and `reload` whenever the list of snapshots may have changed.
 */
export function CreateSnapshot({ cluster: fixed, clusters = NONE, reload, onCreated, onClose }) {
  const notify = useNotify();
  const mounted = useMounted();
  const [values, setValues] = useState({ cluster: "", name: "", description: "" });
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const slow = useSlow(!fixed && !clusters.data && !clusters.error);
  const stop = fixed ? null : obstacle(clusters, slow);
  const chosen = fixed || clusters.data?.clusters.find((cluster) => cluster.id === values.cluster);

  // The fields come after the layer has opened when the clusters were still being read (K3).
  useEffect(() => {
    const at = document.activeElement;
    if (!stop && at?.matches('[role="dialog"]')) at.querySelector("select")?.focus({ preventScroll: true });
  }, [Boolean(stop)]);

  if (stop) {
    return (
      <Overlay>
        <FormPanel
          title="Create snapshot"
          intro={stop.intro}
          error={stop.error}
          submitLabel={stop.retry ? "Try again" : "Create snapshot"}
          submitDisabled={!stop.retry}
          onSubmit={clusters.reload}
          onClose={onClose}
        />
      </Overlay>
    );
  }

  const set = (field) => (value) => {
    setValues((old) => ({ ...old, [field]: value }));
    setErrors((old) => ({ ...old, [field]: "" }));
  };

  const submit = async () => {
    const name = values.name.trim();
    const found = { cluster: chosen ? "" : "Choose a cluster.", name: name ? "" : "Enter a name." };
    setErrors(found);
    setApiError("");
    if (found.cluster || found.name || sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const made = await apiClient.post("/api/snapshots", {
        cluster_id: chosen.id,
        name,
        description: values.description.trim() || null,
      });
      reload?.();
      notify(`Created snapshot ${name} of ${chosen.slug}.`);
      if (!mounted.current) return;
      onClose();
      onCreated?.(made);
    } catch (failure) {
      // A refusal comes with its reason, and so does a cluster that cannot be reached (503): nothing was kept. After
      // anything else the list is the only way to know.
      const unknown = !failure.status || (failure.status >= 500 && failure.status !== 503);
      const message = unknown
        ? `${sentence(failure.message)} The server gave no reason. Look for ${name} in the list before you try again.`
        : failure.message;
      if (unknown) reload?.();
      if (!mounted.current) {
        notify(`Snapshot ${name} was not created: ${message}`);
        return;
      }
      setApiError(message);
      setBusy(false);
      sending.current = false;
    }
  };

  return (
    <Overlay>
      <FormPanel
        title="Create snapshot"
        intro={busy ? "This can take several minutes. Keep this page open to see the result." : intro(fixed ? fixed.slug : "an active cluster")}
        submitLabel="Create snapshot"
        busyLabel="Creating"
        busy={busy}
        error={apiError}
        dirty={Boolean(values.cluster || values.name || values.description)}
        onSubmit={submit}
        onClose={onClose}
      >
        {!fixed && (
          <SelectField
            label="Cluster"
            value={values.cluster}
            onChange={set("cluster")}
            options={clusterOptions(clusters.data.clusters)}
            error={errors.cluster}
          />
        )}
        <TextField
          label="Name"
          value={values.name}
          onChange={set("name")}
          hint="Such as before-migration."
          error={errors.name}
          maxLength={100}
          autocomplete="off"
        />
        <TextArea label="Description" optional value={values.description} onChange={set("description")} maxLength={500} />
      </FormPanel>
    </Overlay>
  );
}
