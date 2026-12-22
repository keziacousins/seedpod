import { useEffect, useState } from "preact/hooks";
import { FormPanel, SelectField, TextArea, TextField, useSlow } from "../kit/index.js";
import { apiClient } from "../lib/api-client.js";
import { useMounted } from "../lib/useMounted.js";
import { useNotify } from "../shell/context.js";
import { BRANCH_NOTE, changeBody, checkForm, createBody, findProfile, formValues, isDirty, list, tagFields, tagsOf, unsure } from "./model.js";
import { TagFields } from "./TagFields.jsx";

const label = ({ name, provider }) => (provider && provider !== "unknown" ? `${name} (${provider})` : name);

/** The profiles to choose from. The one the preset has stays in the list when the server has it no more (F5). */
function profileOptions(profiles, chosen) {
  const options = (profiles || []).map((profile) => ({ value: profile.name, label: label(profile) }));
  if (!chosen) options.unshift({ value: "", label: "Choose a profile" });
  else if (!findProfile(profiles, chosen)) {
    options.push({ value: chosen, label: chosen, disabledReason: profiles && "not on this server" });
  }
  return options;
}

export function providerOptions(providers, chosen, none) {
  const options = [{ value: "", label: none }, ...(providers || []).map((p) => ({ value: p.name, label: p.display_name }))];
  if (chosen && !options.some((option) => option.value === chosen)) {
    options.push({ value: chosen, label: providers ? `${chosen} (not turned on)` : chosen });
  }
  return options;
}

/** The form for a new preset, or for a change of `preset` (F1). Mount it to open it. */
export function PresetForm({ preset, data, onClose, onSaved, onOpen }) {
  const notify = useNotify();
  const mounted = useMounted();
  const [initial] = useState(() => formValues(preset));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [apiError, setApiError] = useState("");
  const [busy, setBusy] = useState(false);

  const profiles = data.profiles.data?.profiles;
  const providers = data.providers.data?.providers;
  const unread = data.profiles.error && !profiles;
  const title = preset ? `Edit ${preset.name}` : "Create preset";
  const submitLabel = preset ? "Save preset" : "Create preset";
  // A new preset needs the list of profiles. A change of another field does not.
  const waiting = !preset && !profiles?.length;
  const slow = useSlow(waiting && data.profiles.loading);

  // The fields come after the layer has opened, so focus is still on the form itself: move it to the first one (K3).
  useEffect(() => {
    const at = document.activeElement;
    if (!waiting && at?.matches('[role="dialog"]')) at.querySelector("input")?.focus({ preventScroll: true });
  }, [waiting]);

  if (waiting) {
    const intro = unread
      ? "The profiles could not be read, so a preset cannot be created."
      : profiles
        ? "There are no profiles, so a preset cannot be created. Profiles are set up on the server."
        : slow && "Loading";
    return (
      <FormPanel
        title={title}
        intro={intro}
        error={unread ? data.profiles.error.message : ""}
        submitLabel={unread ? "Try again" : submitLabel}
        submitDisabled={!unread}
        onSubmit={data.profiles.reload}
        onClose={onClose}
      />
    );
  }

  const profile = findProfile(profiles, values.profile);
  const { shown, dropped } = tagFields(profile, values.tags, tagsOf(preset?.service_overrides));
  const set = (field) => (value) => {
    setValues((old) => ({ ...old, [field]: value }));
    setErrors((old) => ({ ...old, [field]: undefined }));
  };

  const submit = async () => {
    const found = checkForm(values, profile, tagsOf(preset?.service_overrides));
    setErrors(found);
    setApiError("");
    if (Object.keys(found).length) return;
    const body = preset ? changeBody(preset, values, profile) : createBody(values, profile);
    if (preset && !Object.keys(body).length) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const saved = preset
        ? await apiClient.put(`/api/presets/${encodeURIComponent(preset.id)}`, body)
        : await apiClient.post("/api/presets", body);
      onSaved();
      notify(preset ? `Saved preset ${saved.name}.` : `Created preset ${saved.name}.`);
      // Gone, so the person went elsewhere: they are not moved from there.
      if (!mounted.current) return;
      onClose();
      onOpen?.(saved);
    } catch (error) {
      if (!mounted.current) {
        const what = preset ? "saved" : "created";
        notify(`Preset ${values.name.trim()} ${unsure(error) ? "may not have been" : "was not"} ${what}: ${error.message}`);
        return;
      }
      setBusy(false);
      setApiError(error.message);
      if (/already exists/.test(error.message)) setErrors({ name: "Another preset has this name." });
    }
  };

  const fromProfile = profile?.provider && profile.provider !== "unknown" ? `From the profile (${profile.provider})` : "Chosen at deploy";
  const renamed = preset && values.name.trim() !== preset.name;

  return (
    <FormPanel
      title={title}
      submitLabel={submitLabel}
      busyLabel={preset ? "Saving" : "Creating"}
      busy={busy}
      error={apiError}
      dirty={isDirty(values, initial)}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label="Name"
        autocomplete="off"
        value={values.name}
        onChange={set("name")}
        error={errors.name}
        hint={renamed ? "After a new name, a deploy does not reuse a cluster made under the old one." : undefined}
      />
      <TextArea label="Description" optional rows={2} value={values.description} onChange={set("description")} />
      <SelectField
        label="Deployment profile"
        value={values.profile}
        onChange={set("profile")}
        error={errors.profile}
        disabled={!profiles}
        hint={unread ? `Profiles could not be read: ${data.profiles.error.message}. The profile and the image tags stay as they are.` : undefined}
        options={profileOptions(profiles, values.profile)}
      />
      <SelectField
        label="Provider"
        value={values.provider}
        onChange={set("provider")}
        hint={data.providers.error && !providers ? `Providers could not be read: ${data.providers.error.message}` : undefined}
        options={providerOptions(providers, values.provider, fromProfile)}
      />
      <TextField
        label="Default branch"
        mono
        optional
        placeholder="main"
        autocomplete="off"
        spellcheck={false}
        value={values.branch}
        onChange={set("branch")}
        hint={BRANCH_NOTE}
      />
      <TextField
        label="Time to live, in hours"
        inputMode="numeric"
        optional
        placeholder="24"
        value={values.ttl}
        onChange={set("ttl")}
        error={errors.ttl}
        hint="Seedpod destroys a new cluster after this. 1 to 168 hours; 24 if empty."
      />
      {dropped.length > 0 && (
        <p class="sp-intro" role="status">
          This profile has no service for {list(dropped.map(([name, tag]) => `${name} (${tag})`))}. Saving does not keep
          {dropped.length > 1 ? " these tags" : " this tag"}.
        </p>
      )}
      <TagFields services={shown} value={values.tags} onChange={set("tags")} errors={errors.tags} />
    </FormPanel>
  );
}
