import { useMemo } from "preact/hooks";
import { listProblems } from "../lib/list-problems.js";
import { useMinute } from "../lib/useMinute.js";
import { useResource } from "../lib/useResource.js";
import { presetRows } from "./model.js";

// The server sends no event for a preset. A deployment changes how often one was used.
export const PRESETS = { events: ["deployment_status_changed"] };

/** The presets, with the profiles and providers that the list, the panel and the forms name. */
export function usePresets() {
  const presets = useResource("/api/presets", PRESETS);
  const profiles = useResource("/api/registry/profiles");
  const providers = useResource("/api/registry/providers");
  const now = useMinute();

  const records = presets.data?.presets;
  const known = profiles.data?.profiles;
  const rows = useMemo(() => presetRows(records, known, now), [records, known, now]);

  const { error, notes } = listProblems([{ label: "presets", resource: presets }]);
  if (profiles.error && !known) notes.push(`Profiles could not be read: ${profiles.error.message}`);

  return {
    records,
    rows,
    loading: presets.loading,
    error,
    notes,
    profiles,
    providers,
    reload: () => presets.reload(),
    reloadAll: () => Promise.all([presets.reload(), profiles.reload(), providers.reload()]),
  };
}
