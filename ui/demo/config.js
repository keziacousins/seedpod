/**
 * The configuration of the demo API, with the shapes of `seedpod/api/routers/config.py` and the rule routes of
 * `deployments.py`. `seed` is its data at the start of a world: `rulesFile` is what a reload reads again.
 */
import { ApiError, ok } from "./respond.js";

const STRATEGY = "branch_discovery_with_fallback";

const rule = (name, description, repo, branches, action, config, more) => ({
  ...{ name, description, enabled: true, branch_patterns: branches, repo_patterns: [repo], tag_pattern: null, action, config },
  ...more,
});
const RULES = [
  rule("main_stack_feature_branches", "The stack repository gets an ephemeral cluster.", "exampleco-stack", ["feature/*", "dev"], "create_ephemeral", {
    ttl_hours: 1,
    deployment_profile: "exampleco-stack",
  }),
  rule("release_tags", "A version tag goes to staging.", "exampleco-stack", ["main"], "staging_then_manual", { owner: "exampleco-web" }, { tag_pattern: "v*.*.*" }),
  rule("web_2", "The standalone web service.", "exampleco-web-2", ["feature/*", "dev"], "create_ephemeral", { deployment_profile: "exampleco-web-2" }),
  rule("docs_branches", "Documentation branches deploy nothing.", "exampleco-*", ["docs/*"], "no_action", {}, { enabled: false }),
];

const app = (repository, port, more) => ({ repository, port, replicas: 1, required: true, ...more });
const profile = (description, services, more) => ({
  ...{ version: "1.0", description, environment_type: "ephemeral", resolution_strategy: STRATEGY, fallback_branches: ["dev", "main"] },
  cluster_spec: {
    node_specification: { cpu_cores: 2, memory_gb: 4, disk_gb: 30, region_hint: "europe-west" },
    cluster_config: { node_count: 1, ttl_hours: 4, tags: ["ephemeral", "example"] },
  },
  services,
  environment_variables: { shared: { CLUSTER_ID: "{{ cluster_id }}", LOG_JSON: "false" }, services: { web: { PORT: "8000" }, cache: null } },
  ...more,
});
const PROFILES = {
  "exampleco-stack": profile("The whole stack.", {
    api: app("exampleco-api", 8000),
    web: app("exampleco-web", 3000),
    worker: app("exampleco-worker", 0),
    keycloak: app("keycloak", 8080, { external: true, image_override: "keycloak:26.0", deploy_wave: 1 }),
    postgres: app("postgres", 5432, { external: true, image_override: "postgres:16-alpine", deploy_wave: 1 }),
    migrations: app("exampleco-migrations", 0, { replicas: 0, deploy_wave: 2 }),
  }),
  "exampleco-strict": profile("Every service from the same branch.", { api: app("exampleco-api", 8000) }, { resolution_strategy: "strict_branch" }),
  "exampleco-web-2": profile(
    "One web service.",
    {
      web: app("exampleco-web-2", 8000),
      worker: app("exampleco-worker", 0),
      tailscale: app("tailscale", 0, { replicas: 0, external: true, required: false, image_override: "ghcr.io/exampleco/tailscale:latest" }),
    },
    { provider: "tart" },
  ),
};

const strategy = (name, description, fallback_branches, require_triggering_repo, allow_external_fallback) => [
  name,
  {
    ...{ name, description, fallback_branches, require_triggering_repo, allow_external_fallback },
    ...{ explanation: `${description}. This is the longer text of the file about ${name}.`, supported: name === STRATEGY },
  },
];
const STRATEGIES = Object.fromEntries([
  strategy(STRATEGY, "The same branch in all repositories, else a fallback branch", ["dev", "main"], true, true),
  strategy("latest_only", "Always the latest images of main and dev", ["main", "dev"], false, true),
  strategy("strict_branch", "The exact branch for every service, or fail", [], true, false),
]);

export const seed = () => ({
  ruleConfig: {
    ...{ version: "1.0", global_ephemeral_enabled: true, default_ttl_hours: 8, defaults: { ephemeral: { ttl_hours: 8 }, persistent: {} } },
    rules: RULES.map((row) => ({ ...row })),
  },
  rulesFile: RULES,
  configProfiles: PROFILES,
  brokenProfiles: {}, // by name, why the server cannot use the file
  configStrategies: STRATEGIES,
});

function summary({ version, rules, global_ephemeral_enabled }) {
  const enabled_rules = rules.filter((row) => row.enabled).map((row) => row.name);
  const disabled_rules = rules.filter((row) => !row.enabled).map((row) => row.name);
  return {
    ...{ version, total: rules.length, enabled: enabled_rules.length, disabled: disabled_rules.length },
    ...{ global_ephemeral_enabled, enabled_rules, disabled_rules },
  };
}

function setEnabled(world, name, enabled) {
  const found = world.ruleConfig.rules.filter((row) => row.name === name);
  if (!found.length) throw new ApiError(404, `rule '${name}' not found`);
  found[0].enabled = enabled;
  return ok({ status: enabled ? "enabled" : "disabled", rule: name });
}

const own = (map, name, what) => {
  if (!Object.hasOwn(map, name)) throw new ApiError(404, `${what} '${name}' not found`);
  return map[name];
};

export const routes = {
  "GET /api/config/overview": (world) => {
    const [profiles, strategies] = [Object.keys(world.configProfiles), Object.keys(world.configStrategies)];
    return ok({
      rules: summary(world.ruleConfig),
      deployment_profiles: { total: profiles.length, profiles },
      resolution_strategies: { total: strategies.length, strategies, default: STRATEGY },
    });
  },
  "GET /api/config/rules": (world) =>
    ok({ status: "loaded", ...world.ruleConfig, valid_actions: ["create_ephemeral", "no_action"], valid_environments: ["dev", "staging"] }),
  "GET /api/config/deployment-profiles": (world) => {
    const list = Object.entries(world.configProfiles).map(([name, row]) => {
      const { version, description, environment_type, resolution_strategy } = row;
      return [name, { version, description, services: Object.keys(row.services), environment_type, resolution_strategy }];
    });
    return ok({ status: "success", count: list.length, deployment_profiles: Object.fromEntries(list), broken: world.brokenProfiles });
  },
  "GET /api/config/deployment-profiles/:name": (world, { name }) =>
    ok({ status: "success", profile_name: name, config: own(world.configProfiles, name, "profile") }),
  "GET /api/config/resolution-strategies": (world) =>
    ok({ status: "success", count: Object.keys(world.configStrategies).length, strategies: world.configStrategies }),
  "POST /api/rules/reload": (world) => {
    world.ruleConfig.rules = world.rulesFile.map((row) => ({ ...row }));
    return ok({ status: "reloaded", summary: summary(world.ruleConfig) });
  },
  "POST /api/rules/:name/enable": (world, { name }) => setEnabled(world, name, true),
  "POST /api/rules/:name/disable": (world, { name }) => setEnabled(world, name, false),
};
