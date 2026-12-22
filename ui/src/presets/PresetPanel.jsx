import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { Banner, Button, DataTable, Facts, Panel, Section, useSlow } from "../kit/index.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";
import { Overlay } from "../shell/Shell.jsx";
import { DeployPreset } from "./DeployPreset.jsx";
import { DeleteDialog } from "./dialogs.jsx";
import { findProfile, presetFacts, serviceRows } from "./model.js";
import { PresetForm } from "./PresetForm.jsx";
import { PRESETS } from "./usePresets.js";

const COLUMNS = [
  { key: "name", label: "Service", kind: "name", width: 160 },
  { key: "repository", label: "Repository", kind: "mono", width: 220 },
  { key: "port", label: "Port", kind: "text", width: 120 },
  { key: "tag", label: "Image tag", kind: "text", width: 220, wrap: true },
];

/** One preset: what a deploy of it takes, and what can be done with it. */
export function PresetPanel({ id, data, links }) {
  const resource = useResource(`/api/presets/${encodeURIComponent(id)}`, PRESETS);
  const preset = resource.data;
  const row = data.rows.find((item) => item.id === id);
  const now = useMinute();
  const slow = useSlow(!preset && resource.loading);
  const [asking, setAsking] = useState(null); // "deploy", "edit" or "delete"

  const profiles = data.profiles.data?.profiles;
  const profile = preset && findProfile(profiles, preset.profile_name);
  const gone = Boolean(preset && profiles && !profile);
  const changed = () => {
    resource.reload();
    data.reload();
  };
  // The form and the dialog say what is there now.
  const ask = (action) => {
    data.profiles.reload();
    setAsking(action);
  };
  const close = () => setAsking(null);
  const actions = preset && (
    <>
      <Button onClick={() => ask("edit")}>Edit</Button>
      <Button kind="danger" onClick={() => ask("delete")}>
        Delete
      </Button>
      {!gone && (
        <Button kind="primary" onClick={() => ask("deploy")}>
          Deploy
        </Button>
      )}
    </>
  );

  return (
    <>
      <Panel
        title={preset?.name || row?.name || "Preset"}
        actions={actions}
        tabs={resource.error && !preset ? undefined : [{ id: "overview", label: "Overview", href: links.preset(id) }]}
        tab="overview"
        onClose={() => go(links.list())}
      >
        {resource.error && (
          <Banner
            title={preset ? "Could not refresh. What is shown may be old." : "Could not load the preset"}
            text={resource.error.status === 404 ? "There is no preset with this ID." : resource.error.message}
            action={<Button onClick={resource.reload}>Try again</Button>}
          />
        )}
        {gone && (
          <Banner
            title={`The profile ${preset.profile_name} is not on this server`}
            text="This preset cannot be deployed. Edit it and choose another profile."
          />
        )}
        {slow && <p class="sp-intro">Loading</p>}
        {preset && (
          <>
            <Facts
              items={presetFacts(preset, profile, now).map(({ exact, ...fact }) =>
                exact ? { ...fact, value: <span title={exact}>{fact.value}</span> } : fact,
              )}
            />
            <Section title="Services">
              {data.profiles.error && !profiles && (
                <p class="sp-intro">The services of the profile could not be read: {data.profiles.error.message}</p>
              )}
              <DataTable
                embed
                label="Services"
                columns={COLUMNS}
                rows={serviceRows(preset, profile)}
                loading={data.profiles.loading}
                emptyText={profile ? "The profile has no services." : "No held image tags."}
              />
            </Section>
          </>
        )}
      </Panel>
      {asking === "deploy" && (
        <Overlay>
          <DeployPreset preset={preset} data={data} onClose={close} onDone={changed} />
        </Overlay>
      )}
      {asking === "edit" && (
        <Overlay>
          <PresetForm preset={preset} data={data} onClose={close} onSaved={changed} />
        </Overlay>
      )}
      {asking === "delete" && (
        <Overlay>
          <DeleteDialog preset={preset} links={links} onClose={close} onDone={data.reload} />
        </Overlay>
      )}
    </>
  );
}
