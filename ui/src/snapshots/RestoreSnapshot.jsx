import { useEffect, useRef, useState } from "preact/hooks";
import { CheckField, FormPanel, SelectField, TickField, useSlow } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { useNotify } from "../shell/context.js";
import { Overlay } from "../shell/Shell.jsx";
import { obstacle } from "./clusters.js";
import { clusterOptions, failedText, refusedText, restorable, restoreBody, serviceOptions, targetWarning } from "./model.js";
import { useMounted } from "./useMounted.js";

// What `pg_restore --clean --if-exists` and a mysql dump do, and that nothing stops the apps or other work meanwhile.
const LOST =
  "Tables that are in the snapshot are deleted and made again from it, so what is in them now is lost. Other tables stay. Take a snapshot of the cluster first if you may need that data.";
const DURING =
  "The apps keep running. Databases are restored one at a time, and after a failure nothing is rolled back. This cannot be undone.";

/** The form that writes a snapshot into a cluster (F1). Mount it to open it. The server answers when it is done. */
export function RestoreSnapshot({ snapshot, source, clusters, onClose }) {
  const notify = useNotify();
  const mounted = useMounted();
  const services = snapshot.services || [];
  const [target, setTarget] = useState("");
  const [chosen, setChosen] = useState(() => services.filter(restorable).map((service) => service.service_name));
  const [replace, setReplace] = useState(false);
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const slow = useSlow(!clusters.data && !clusters.error);
  const cluster = clusters.data?.clusters.find((item) => item.id === target);

  const none = !services.some(restorable);
  const stop = none
    ? { intro: services.length ? "Seedpod has no restore command for these databases." : "This snapshot has no databases, so there is nothing to restore." }
    : obstacle(clusters, slow);

  useEffect(() => {
    const at = document.activeElement;
    if (!stop && at?.matches('[role="dialog"]')) at.querySelector("select")?.focus({ preventScroll: true });
  }, [Boolean(stop)]);

  if (stop) {
    return (
      <Overlay>
        <FormPanel
          title={`Restore ${snapshot.name}`}
          intro={stop.intro}
          error={stop.error}
          submitLabel={stop.retry ? "Try again" : "Restore"}
          submitDisabled={!stop.retry}
          onSubmit={clusters.reload}
          onClose={onClose}
        />
      </Overlay>
    );
  }

  const change = (set, field) => (value) => {
    set(value);
    setErrors((old) => ({ ...old, [field]: "" }));
  };

  const submit = async () => {
    const found = {
      target: cluster?.status === "active" ? "" : "Choose an active cluster.",
      services: chosen.length ? "" : "Choose at least one database.",
      replace: replace ? "" : "Tick this to restore.",
    };
    setErrors(found);
    setApiError("");
    if (found.target || found.services || found.replace || sending.current) return;
    sending.current = true;
    setBusy(true);
    let message;
    try {
      const result = await apiClient.post(
        `/api/snapshots/${encodeURIComponent(snapshot.id)}/restore`,
        restoreBody(snapshot, cluster.id, chosen),
      );
      if (result.success) {
        notify(`Restored ${snapshot.name} into ${cluster.slug}.`);
        if (mounted.current) onClose();
        return;
      }
      message = failedText(result, chosen);
    } catch (failure) {
      message = refusedText(failure, cluster.slug);
    }
    if (!mounted.current) {
      notify(`Restore of ${snapshot.name} into ${cluster.slug}: ${message}`);
      return;
    }
    setApiError(message);
    setBusy(false);
    sending.current = false;
  };

  const warning = targetWarning(source, cluster);

  return (
    <Overlay>
      <FormPanel
        title={`Restore ${snapshot.name}`}
        intro={busy ? "This can take several minutes. Keep this page open to see the result." : DURING}
        submitLabel="Restore"
        busyLabel="Restoring"
        busy={busy}
        error={apiError}
        dirty={Boolean(target || replace)}
        onSubmit={submit}
        onClose={onClose}
      >
        <SelectField
          label="Restore into"
          value={target}
          onChange={change((value) => {
            setTarget(value);
            setReplace(false); // the tick was for the cluster chosen before
          }, "target")}
          options={clusterOptions(clusters.data.clusters)}
          hint={warning || undefined}
          error={errors.target}
        />
        <CheckField
          label="Databases to restore"
          value={chosen}
          onChange={change(setChosen, "services")}
          options={serviceOptions(services)}
          error={errors.services}
        />
        <TickField
          label={cluster ? `Replace the data in ${cluster.slug}` : "Replace the data in that cluster"}
          value={replace}
          onChange={change(setReplace, "replace")}
          hint={LOST}
          error={errors.replace}
        />
      </FormPanel>
    </Overlay>
  );
}
