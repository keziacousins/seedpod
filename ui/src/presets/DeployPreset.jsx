import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { Banner, CheckField, FormPanel, RadioField, SelectField, TextField, TickField } from "../kit/index.js";
import { busyOn } from "../deployments/model.js";
import { deploymentUrl } from "../deployments/routes.js";
import { apiClient } from "../lib/api-client.js";
import { formatBytes } from "../lib/metrics.js";
import { useResource } from "../lib/useResource.js";
import {
  branchOf,
  checkDeploy,
  deployBody,
  deployOutcome,
  deployTarget,
  deployValues,
  findProfile,
  imageNote,
  isDirty,
  list,
  providerOf,
  snapshotLabel,
  tagsOf,
  targetText,
  unknownTargetText,
} from "./model.js";
import { providerOptions } from "./PresetForm.jsx";

const ON_CLUSTERS = { events: ["cluster_state_changed"] };
// What changes which run has a cluster.
const ON_RUNS = {
  events: ["deployment_status_changed", "cluster_state_changed", "workflow_progress", "job_started", "job_completed", "job_failed"],
};

/** The held tags of the preset, and the addresses that the server asks for. */
function heldText(preset, profile) {
  const tags = Object.entries(tagsOf(preset.service_overrides));
  if (!tags.length) return "";
  const held = `This preset holds ${list(tags.map(([name, tag]) => `${name} at ${tag}`))}.`;
  const unsure = tags.flatMap(([name, tag]) => {
    const service = profile?.services.find((item) => item.name === name);
    return service && !service.repository.includes("/") ? [imageNote(service.repository, tag)] : [];
  });
  return [held, ...unsure].join(" ");
}

/** The data to start with: one snapshot, or the newest that matches when the deployment runs. */
function Restore({ values, set, errors, snapshots, reuse }) {
  const all = snapshots.data?.snapshots;
  const chosen = all?.find((snapshot) => snapshot.id === values.snapshot);
  const databases = chosen?.services || [];
  const unread = snapshots.error && !all;
  return (
    <>
      <TickField
        label="Start with data from a snapshot"
        value={values.restore}
        onChange={set("restore")}
        hint={
          values.restore
            ? `${reuse ? `This overwrites the databases of ${reuse.slug}. ` : ""}A profile with no database fails the deployment.`
            : undefined
        }
      />
      {values.restore && (
        <>
          <RadioField
            label="Snapshot"
            value={values.mode}
            onChange={set("mode")}
            options={[
              { value: "specific", label: "One that I choose" },
              { value: "latest", label: "The latest one that matches" },
            ]}
          />
          {values.mode === "specific" ? (
            <>
              <SelectField
                label="Which snapshot"
                value={values.snapshot}
                onChange={(id) => {
                  set("snapshot")(id);
                  set("services")(null);
                }}
                error={errors.snapshot}
                hint={
                  unread
                    ? `Snapshots could not be read: ${snapshots.error.message}`
                    : !all
                      ? "Reading snapshots."
                      : all.length
                        ? undefined
                        : "There are no snapshots."
                }
                options={[
                  { value: "", label: "Choose a snapshot" },
                  ...(all || []).map((snapshot) => ({ value: snapshot.id, label: snapshotLabel(snapshot) })),
                ]}
              />
              {databases.length > 0 && (
                <CheckField
                  label="Databases to restore"
                  value={values.services || databases.map((database) => database.service_name)}
                  onChange={set("services")}
                  error={errors.services}
                  options={databases.map((database) => ({
                    value: database.service_name,
                    label: database.service_name,
                    aside: formatBytes(database.size_bytes),
                  }))}
                />
              )}
            </>
          ) : (
            <>
              <TextField
                label="Branch of the snapshot"
                mono
                optional
                placeholder="Any branch"
                autocomplete="off"
                value={values.fromBranch}
                onChange={set("fromBranch")}
              />
              <TextField
                label="Not older than, in days"
                type="number"
                min="1"
                optional
                value={values.maxAge}
                onChange={set("maxAge")}
                error={errors.maxAge}
                hint="Any profile's snapshot can match. If none does, the deployment goes on without data."
              />
            </>
          )}
        </>
      )}
    </>
  );
}

/** The form to deploy a preset (F1). Mount it to open it. */
export function DeployPreset({ preset, data, onClose, onDone }) {
  const [initial] = useState(() => deployValues(preset));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState("");
  const [busy, setBusy] = useState(false);

  const profiles = data.profiles.data?.profiles;
  const profile = findProfile(profiles, preset.profile_name);
  const providers = data.providers.data?.providers;
  const usual = providerOf(preset, profile);
  const branch = branchOf(preset, values);

  // Whether this deploys to a running cluster, and whether that cluster can take a deployment now.
  const clusters = useResource("/api/clusters", ON_CLUSTERS);
  const target = clusters.data && deployTarget(preset, branch, clusters.data.clusters);
  const reuse = target?.kind === "reuse" ? target.cluster : null;
  const checking = clusters.loading;
  const workflows = useResource(reuse ? "/api/workflows" : null, ON_RUNS);
  const siblings = useResource(
    reuse && workflows.error ? `/api/deployments?cluster_id=${encodeURIComponent(reuse.id)}` : null,
    ON_RUNS,
  );
  const running = workflows.data?.workflows;
  const other = reuse
    ? busyOn({
        clusterId: reuse.id,
        workflows: running,
        siblings: siblings.data?.deployments,
        siblingsFailed: Boolean(siblings.error),
      })
    : { block: "", warn: "" };
  const checkingRuns = Boolean(reuse) && !running && !workflows.error;

  const snapshots = useResource(values.restore ? "/api/snapshots" : null);
  const snapshot = snapshots.data?.snapshots.find((item) => item.id === values.snapshot);

  const set = (field) => (value) => {
    setValues((old) => ({ ...old, [field]: value }));
    setErrors((old) => ({ ...old, [field]: undefined }));
  };

  const submit = async () => {
    const found = checkDeploy(values, { needsProvider: Boolean(profile) && !usual.name && !reuse, reuse, snapshot });
    setErrors(found);
    setApiError("");
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const result = await apiClient.post(
        `/api/presets/${encodeURIComponent(preset.id)}/deploy`,
        deployBody(preset, values, { reuse, snapshot }),
      );
      const outcome = deployOutcome(result);
      onDone();
      if (outcome.failure) {
        setBusy(false);
        setApiError(outcome.failure);
        return;
      }
      onClose();
      // No notice: the shell drops one when the section changes, and the deployment says what it is.
      go(deploymentUrl(outcome.id));
    } catch (error) {
      setBusy(false);
      setApiError(error.message);
    }
  };

  const none = usual.name
    ? `${usual.name} (from the ${usual.from})`
    : profile
      ? "Choose a provider"
      : "From the profile";
  const unlisted = usual.name && providers && !providers.some((p) => p.name === usual.name);
  const kept = reuse ? "The running cluster keeps its own." : undefined;

  return (
    <FormPanel
      title={`Deploy ${preset.name}`}
      intro={preset.description}
      submitLabel="Deploy"
      busyLabel="Deploying"
      submitDisabled={checking || checkingRuns || Boolean(other.block)}
      busy={busy}
      error={apiError}
      dirty={isDirty(values, initial)}
      onSubmit={submit}
      onClose={onClose}
    >
      {other.block && <Banner tone="warn" title="It cannot be deployed now" text={other.block} />}
      <p class="sp-intro" role="status">
        {checking || checkingRuns
          ? "Checking for a running cluster."
          : target
            ? [targetText(target, branch), other.warn].filter(Boolean).join(" ")
            : unknownTargetText(clusters.error?.message)}
      </p>
      <TextField
        label="Branch"
        mono
        autocomplete="off"
        spellcheck={false}
        placeholder={preset.default_branch || "main"}
        value={values.branch}
        onChange={set("branch")}
        hint={["Seedpod uses the images built from this branch.", heldText(preset, profile)].filter(Boolean).join(" ")}
      />
      <SelectField
        label="Provider"
        value={reuse ? "" : values.provider}
        onChange={set("provider")}
        error={errors.provider}
        disabled={Boolean(reuse)}
        hint={
          kept ||
          (data.providers.error && !providers
            ? `Providers could not be read: ${data.providers.error.message}`
            : unlisted && !values.provider
              ? `${usual.name} is not turned on on this server.`
              : undefined)
        }
        options={
          reuse
            ? [{ value: "", label: reuse.provider }]
            : providerOptions(providers, values.provider, none)
        }
      />
      <TextField
        label="Time to live, in hours"
        type={reuse ? "text" : "number"}
        min="1"
        max="168"
        disabled={Boolean(reuse)}
        value={reuse ? "Unchanged" : values.ttl}
        onChange={set("ttl")}
        error={errors.ttl}
        hint={kept || "Seedpod destroys the cluster after this. You can extend it."}
      />
      <Restore values={values} set={set} errors={errors} snapshots={snapshots} reuse={reuse} />
    </FormPanel>
  );
}
