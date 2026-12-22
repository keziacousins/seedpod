import { useMemo } from "preact/hooks";
import { listProblems } from "../lib/list-problems.js";
import { useResource } from "../lib/useResource.js";
import { configRows, summaryNotes } from "./model.js";

/**
 * The rules, profiles and strategies. The server sends no event when one of them changes: they are read again after
 * the page's own actions and after a lost connection.
 */
export function useConfig() {
  const rules = useResource("/api/config/rules");
  const profiles = useResource("/api/config/deployment-profiles");
  const strategies = useResource("/api/config/resolution-strategies");
  const overview = useResource("/api/config/overview");

  const config = rules.data;
  const byName = profiles.data?.deployment_profiles;
  const broken = profiles.data?.broken;
  const known = strategies.data?.strategies;
  const fallback = overview.data?.resolution_strategies?.default || "";
  const rows = useMemo(
    () => configRows({ config, profiles: byName, broken, strategies: known, fallback }),
    [config, byName, broken, known, fallback],
  );

  const parts = [
    { label: "rules", resource: rules },
    { label: "profiles", resource: profiles },
    { label: "strategies", resource: strategies },
  ];
  const { error, notes } = listProblems(parts);
  if (overview.error && !overview.data) notes.push(`The default strategy could not be read: ${overview.error.message}`);

  return {
    ...{ rules, profiles, strategies, fallback, rows, error },
    notes: [...summaryNotes(config, fallback), ...notes],
    // Until all three have answered, a group could say "nothing" about a list that is on its way.
    loading: parts.some(({ resource }) => resource.loading),
    reload: () => Promise.all([rules, profiles, strategies, overview].map((resource) => resource.reload())),
  };
}
