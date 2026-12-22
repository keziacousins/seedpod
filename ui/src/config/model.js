/**
 * The words of the Config page. Each sentence about what the server does says what these do:
 * `seedpod/services/rules.py` (matching), `seedpod/app/services/deployment_service.py` (what an action reads),
 * `seedpod/app/services/profiles.py` (profiles and strategies) and `rules_admin.py` (reload, enable, disable).
 */
import { toYaml } from "./yaml.js";

// The server's own defaults, for what a file leaves out.
export const DEFAULT_PROFILE = "ephemeral-stack";
export const DEFAULT_PROVIDER = "digitalocean";
const DEFAULT_FALLBACK = ["dev", "main"];

const RULES_FILE = "deployment-rules.yml";
const STRATEGIES_FILE = "resolution-strategies.yml";

const joined = (values) => (values || []).join(", ");
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What a rule matches, in a few words for the list. */
export const matchText = (rule) =>
  [joined(rule.repo_patterns), joined(rule.branch_patterns), rule.tag_pattern && `tag ${rule.tag_pattern}`]
    .filter(Boolean)
    .join(" · ");

/** The strategy a profile names, when this server refuses it; else null. `strategies` is undefined while unknown. */
export function refusedStrategy(name, strategies, fallback) {
  if (name === null || name === undefined || !strategies || (fallback && name === fallback)) return null;
  return Object.hasOwn(strategies, name) && strategies[name].supported ? null : name;
}

/** A strategy's name as it is shown: the server refuses an empty one, so it must be seen. */
export const strategyName = (name) => (name === "" ? '"" (empty)' : name);

const CANNOT = { tone: "fail", state: "Cannot deploy" };

export const createsNothing = (rule, config) => rule.action === "create_ephemeral" && !config.global_ephemeral_enabled;

/**
 * Why a rule that would deploy never does: `{off}`, `{broken}`, `{absent}` or `{refused, profile}`, else null. Nothing is claimed
 * about a profile while the profiles, or its strategy, could not be read.
 */
export function ruleBlock(rule, config, { profiles, broken, strategies, fallback }) {
  if (createsNothing(rule, config)) return { off: true };
  const { profile } = ruleEffect(rule, config);
  if (!profile || !profiles) return null;
  if (broken && Object.hasOwn(broken, profile)) return { broken: broken[profile], profile };
  if (!Object.hasOwn(profiles, profile)) return { absent: true, profile };
  const refused = refusedStrategy(profiles[profile].resolution_strategy, strategies, fallback);
  return refused === null ? null : { refused, profile };
}

export function ruleState(rule, config, known) {
  if (!rule.enabled) return { tone: "idle", state: "Disabled" };
  return ruleBlock(rule, config, known) ? CANNOT : { tone: "ok", state: "Enabled" };
}

/** The position, from 1, of the rule with this name. The server refuses a file with two of one name. */
export const positionOf = (rules, name) => rules.findIndex((rule) => String(rule.name) === name) + 1;

/** Why the server's route to enable and disable cannot be given this rule's name, else "". */
export function unreachable(rule) {
  if (typeof rule.name !== "string") return "A rule whose name is not text cannot be enabled or disabled.";
  if (rule.name.includes("/") || rule.name === "." || rule.name === "..") {
    return "A rule with a / in its name, or the name . or .., cannot be enabled or disabled from here.";
  }
  return "";
}
const strategyState = (strategy) =>
  strategy.supported ? { tone: "ok", state: "Supported" } : { tone: "idle", state: "Not supported" };

/** One list of the three kinds. Rules come first, in the order the server tries them. */
export function configRows({ config, profiles, broken, strategies, fallback }) {
  const rules = config?.rules;
  const row = (kind, name, more) => ({
    ...{ id: `${kind}:${name}`, group: kind, name },
    ...more,
  });
  return [
    ...(rules || []).map((rule, i) =>
      row("rules", String(rule.name), {
        ...{ id: `rules:${rule.name}:${i}`, sub: `Rule ${i + 1} of ${rules.length}`, kind: "Rule" },
        ...{ match: matchText(rule), file: RULES_FILE },
        ...ruleState(rule, config, { profiles, broken, strategies, fallback }),
      }),
    ),
    ...Object.entries(profiles || {}).map(([name, profile]) =>
      row("profiles", name, {
        ...{ sub: count(profile.services?.length || 0, "service"), kind: "Profile", file: `${name}.yml` },
        ...(refusedStrategy(profile.resolution_strategy, strategies, fallback) === null ? { tone: "none", state: "" } : CANNOT),
      }),
    ),
    ...Object.keys(broken || {}).map((name) =>
      row("profiles", name, { sub: "The file is broken", kind: "Profile", file: `${name}.yml`, ...CANNOT }),
    ),
    ...Object.entries(strategies || {}).map(([name, strategy]) =>
      row("strategies", name, {
        ...{ sub: name === fallback ? "Default strategy" : "Resolution strategy", kind: "Strategy", file: STRATEGIES_FILE },
        ...strategyState(strategy),
      }),
    ),
  ];
}

/** The facts of the whole configuration, as sentences under the list. */
export function summaryNotes(config, fallback) {
  const notes = [];
  if (config) {
    const on = config.rules.filter((rule) => rule.enabled).length;
    const ttl = config.defaults?.ephemeral?.ttl_hours ?? config.default_ttl_hours;
    notes.push(`Rules version ${config.version}: ${on} enabled, ${config.rules.length - on} disabled.`);
    notes.push(
      config.global_ephemeral_enabled
        ? `Ephemeral clusters are on. One lives ${ttl ? `${ttl}h` : "without a time limit"} when its rule sets no time.`
        : "Ephemeral clusters are off. An update that matches a rule that creates one stops there and does nothing.",
    );
  }
  if (fallback) notes.push(`Default strategy: ${fallback}.`);
  return notes;
}

/** `rules.py`, `_build_config`: the defaults of the action's family, with the rule's own config over them, and a last resort for the time. */
export function ruleConfig(rule, { defaults, default_ttl_hours }) {
  let family = null;
  if (rule.action === "create_ephemeral") family = "ephemeral";
  if (["update_environment", "staging_then_manual"].includes(rule.action)) family = "persistent";
  const ttl_hours = rule.config?.ttl_hours ?? defaults?.[family]?.ttl_hours ?? default_ttl_hours;
  return { ...defaults?.[family], ...rule.config, ...(family === "ephemeral" && { ttl_hours }) };
}

/** What the action of a rule does, and the environment and profile that follow from it. */
export function ruleEffect(rule, server, off = false) {
  if (off && rule.action === "create_ephemeral") {
    return { text: "Nothing is deployed while ephemeral clusters are off.", profile: null };
  }
  const config = ruleConfig(rule, server);
  const profile = config.deployment_profile || DEFAULT_PROFILE;
  const named = !config.deployment_profile ? `${profile} (the rule names none)` : profile;
  const cluster = "It uses the active cluster of that repository and branch, or creates one.";
  if (rule.action === "create_ephemeral") {
    const ttl = config.ttl_hours ? `${config.ttl_hours}h` : "No limit";
    const only = "The time to live is for a new cluster: a deployment to an active one does not move its end.";
    return { text: `Deploys the branch to an ephemeral cluster. ${cluster} ${only}`, environment: "ephemeral", ttl, profile, named };
  }
  if (rule.action === "update_environment") {
    return { text: `Deploys to the ${config.environment} environment. ${cluster}`, environment: config.environment, profile, named };
  }
  if (rule.action === "staging_then_manual") {
    const text = `Deploys to staging at once. ${cluster} Despite its name, no approval follows: nothing waits for a person or is promoted later.`;
    return { text, environment: "staging", profile, named };
  }
  return { text: "Nothing is deployed. The update stops at this rule.", profile: null };
}

/** The keys of a rule's own config that no deployment reads. */
export function unreadKeys(rule) {
  const read = {
    create_ephemeral: ["ttl_hours", "deployment_profile"],
    update_environment: ["environment", "deployment_profile"],
    staging_then_manual: ["deployment_profile"],
  }[rule.action];
  return Object.keys(rule.config || {}).filter((key) => !read?.includes(key));
}

export function matchSentences(rule) {
  return [
    "Rules are tried from the top. The first enabled rule that matches decides, and the rest are not tried.",
    "In a pattern, * stands for any text, slashes too, ? for one character, and [ab] for one of the characters in it. Capital letters count in branches and tags, not in repositories.",
    rule.tag_pattern
      ? "An update with a tag is matched on the tag only, whatever its branch. An update without a tag is matched on the branch."
      : "A tag on an update changes nothing: this rule looks at the branch.",
  ];
}

const shown = (value) => (value !== null && typeof value === "object" ? JSON.stringify(value) : String(value));
export const configFacts = (config) =>
  Object.entries(config || {}).map(([label, value]) => ({ label, value: shown(value), mono: true }));

export function toggleText(rule) {
  const undo = "Reloading the rules or restarting the server undoes this.";
  if (rule.enabled) {
    return `The server skips this rule from now on, so an update goes to a later rule, or does nothing. Clusters and deployments stay as they are. ${undo}`;
  }
  return `The server uses this rule again, in its place in the order. ${undo}`;
}

export const toggledText = (rule) => `${rule.enabled ? "Disabled" : "Enabled"} rule ${rule.name}.`;

export const RELOAD_TEXT =
  "The server reads deployment-rules.yml again and replaces its rules. A rule enabled or disabled here goes back to what the file says. If the file is not valid, the current rules stay. Profiles and strategies need no reload.";

export const reloadedText = ({ total, enabled }) => `Reloaded the rules: ${count(total, "rule")}, ${enabled} enabled.`;

/** A failure with no status, or 500 and up, may still have been done. */
const unsure = (error) => !error.status || error.status >= 500;

/** For a change that failed after its dialog was gone. `words` is `{failed, maybe}`. */
export const failureText = (error, { failed, maybe }) =>
  unsure(error) ? `No sure answer came: ${error.message}. ${maybe}` : `${failed}: ${error.message}`;

export function mayBeDone(error) {
  if (!unsure(error)) return error;
  return Object.assign(new Error(`${error.message}. It may have been done: look at the list.`), { status: error.status });
}

const HEADING = "# What the server read, written as YAML again. It is not the file: comments are not here.\n";

/** A rule with the names its file uses. The server names the branch patterns in the plural. */
export function ruleYaml({ branch_patterns, tag_pattern, name, description, enabled, repo_patterns, action, config }) {
  const file = { name, description, enabled, repo_patterns, branch_pattern: branch_patterns };
  return HEADING + toYaml({ ...file, ...(tag_pattern && { tag_pattern }), action, config });
}

export const profileYaml = (config) => HEADING + toYaml(config);

const spec = (profile) => profile.cluster_spec || {};

/** The cluster a deployment of the profile creates, where the file says it (`deployment_service.py`). */
export function clusterFacts(profile) {
  const node = spec(profile).node_specification || {};
  const nodes = spec(profile).cluster_config?.node_count;
  const unit = (value, text) => (value === undefined || value === null ? null : `${value}${text}`);
  return [
    { label: "Provider", value: profile.provider || `${DEFAULT_PROVIDER} (the server's default)` },
    { label: "Nodes", value: nodes ?? 1 },
    { label: "CPU cores", value: node.cpu_cores },
    { label: "Memory", value: unit(node.memory_gb, " GB") },
    { label: "Disk", value: unit(node.disk_gb, " GB") },
    { label: "Region", value: node.region_hint },
  ];
}

export function profileFacts(profile, strategy) {
  const fallback = profile.fallback_branches?.length ? profile.fallback_branches : DEFAULT_FALLBACK;
  return [
    { label: "Version", value: profile.version ?? "1.0", mono: true },
    { label: "Environment type", value: profile.environment_type },
    strategy,
    { label: "Fallback branches", value: joined(fallback), mono: true },
  ];
}

export function serviceRows(profile) {
  return Object.entries(profile.services || {}).map(([name, service]) => {
    const s = service || {};
    const built = `Built from ${s.branch_override || "the branch"}, else a fallback branch`;
    const image = s.image_override || (s.external ? "" : built);
    // The server takes 3 only when the key is absent, and refuses what is not a whole number from 0.
    const wave = s.deploy_wave === undefined ? 3 : s.deploy_wave;
    const sound = Number.isInteger(wave) && wave >= 0;
    return {
      ...{ id: name, name, sub: s.repository || name, image },
      ...{ port: s.port || "", replicas: s.replicas ?? "", wave: sound ? wave : `${JSON.stringify(wave)} (refused)` },
    };
  });
}

export const NO_DEPLOYMENT = "With no active cluster, no deployment is recorded.";

export const NOT_FOUND = {
  rules: "There is no rule with this name on this server. The rules file may have changed since the link was made.",
  profiles: "There is no profile with this name on this server. It may have been renamed or removed since the link was made.",
  strategies: "There is no resolution strategy with this name on this server. It may have been renamed or removed since the link was made.",
};
