import { route as go } from "preact-router";
import { useState } from "preact/hooks";
import { DrillDown } from "../kit/index.js";
import { Overlay } from "../shell/Shell.jsx";
import { usePage } from "../shell/context.js";
import { PresetForm } from "./PresetForm.jsx";
import { PresetList } from "./PresetList.jsx";
import { PresetPanel } from "./PresetPanel.jsx";
import { createLinks } from "./routes.js";
import { usePresets } from "./usePresets.js";

/** The presets, one panel over them, and the form for a new one. It stays mounted for every URL of the page. */
export function PresetsPage({ route }) {
  const { list, preset } = route;
  const links = createLinks(list);
  const data = usePresets();
  const [creating, setCreating] = useState(false);

  const name = preset && (data.rows.find(({ id }) => id === preset.id)?.name || "Preset");
  usePage({
    crumbs: [{ label: "Presets", href: preset && links.list() }, ...(preset ? [{ label: name, href: links.preset(preset.id) }] : [])],
    title: name || "Presets",
  });

  return (
    <>
      <DrillDown
        list={(cover) => (
          <PresetList data={data} route={route} links={links} cover={cover} onCreate={() => setCreating(true)} />
        )}
        panels={[preset && (() => <PresetPanel key={preset.id} id={preset.id} data={data} links={links} />)]}
      />
      {creating && (
        <Overlay>
          <PresetForm
            data={data}
            onClose={() => setCreating(false)}
            onSaved={(made) => {
              data.reload();
              go(links.preset(made.id));
            }}
          />
        </Overlay>
      )}
    </>
  );
}
