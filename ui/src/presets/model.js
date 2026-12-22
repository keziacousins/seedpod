/** What the Presets page shows, checks and sends, made from what the API sends. No requests and no clock in here. */
import { formatAgo, formatWhen, sentence } from "../lib/format.js";
import { formatBytes } from "../lib/metrics.js";
import { parseUTC } from "../lib/time-utils.js";

/** What the server uses when neither the deploy nor the preset says. */
export const DEFAULT_TTL = 24;
export const DEFAULT_BRANCH = "main";
export const MAX_TTL = 168;
/** A tag as a container registry takes it. */
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

const times = (count) => `${count || 0} ${count === 1 ? "time" : "times"}`;
export const list = (items) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

export const findProfile = (profiles, name) => profiles?.find((profile) => profile.name === name);
const profileProvider = (profile) => (profile?.provider && profile.provider !== "unknown" ? profile.provider : "");

/** The provider of a deploy that names none, and where it comes from. */
export function providerOf(preset, profile) {
  if (preset.default_provider) return { name: preset.default_provider, from: "preset" };
  const name = profileProvider(profile);
  return name ? { name, from: "profile" } : { name: "", from: "" };
}

/** `{service: tag}` from `{service: {tag}}`, without what has no tag. */
export const tagsOf = (overrides) =>
  Object.fromEntries(
    Object.entries(overrides || {})
      .filter(([, override]) => override?.tag)
      .map(([name, override]) => [name, override.tag]),
  );

const overridesOf = (tags) => Object.fromEntries(Object.entries(tags).map(([name, tag]) => [name, { tag }]));

export function presetRows(presets = [], profiles, now) {
  return presets.map((preset) => ({
    id: preset.id,
    name: preset.name,
    sub: preset.description || "",
    tone: "none", // S3: a preset has no state
    profile: preset.profile_name,
    environment: preset.environment,
    branch: preset.default_branch || "",
    provider: providerOf(preset, findProfile(profiles, preset.profile_name)).name,
    ttl: `${preset.default_ttl_hours || DEFAULT_TTL}h`,
    hours: preset.default_ttl_hours || DEFAULT_TTL,
    uses: preset.use_count || 0,
    used: formatAgo(preset.last_used_at, now),
    usedExact: formatWhen(preset.last_used_at),
    usedAt: parseUTC(preset.last_used_at)?.getTime() ?? null,
  }));
}

export function presetFacts(preset, profile, now) {
  const provider = providerOf(preset, profile);
  return [
    { label: "Profile", value: preset.profile_name, href: `/config/profiles/${encodeURIComponent(preset.profile_name)}` },
    {
      label: "Provider",
      value: provider.name ? `${provider.name}${provider.from === "profile" ? " (from the profile)" : ""}` : "Chosen at deploy",
    },
    { label: "Environment", value: preset.environment },
    { label: "Default branch", value: preset.default_branch || `${DEFAULT_BRANCH} (default)`, mono: true },
    { label: "Time to live", value: preset.default_ttl_hours ? `${preset.default_ttl_hours}h` : `${DEFAULT_TTL}h (default)` },
    { label: "Used", value: times(preset.use_count) },
    { label: "Last used", value: formatAgo(preset.last_used_at, now), exact: formatWhen(preset.last_used_at) },
    { label: "Created", value: formatWhen(preset.created_at) },
    { label: "Created by", value: preset.created_by },
    { label: "ID", value: preset.id, mono: true, copy: true },
    { label: "Description", value: preset.description },
  ];
}

/** Every service of the profile, then every held tag that the profile has no service for. */
export function serviceRows(preset, profile) {
  const tags = tagsOf(preset.service_overrides);
  const services = profile?.services || [];
  const rows = services.map((service) => ({
    id: service.name,
    name: service.name,
    tone: "none",
    repository: service.repository,
    port: service.port || "",
    tag: tags[service.name] ? `Held at ${tags[service.name]}` : service.external ? "From the profile" : "From the branch",
  }));
  const rest = Object.entries(tags)
    .filter(([name]) => !services.some((service) => service.name === name))
    .map(([name, tag]) => ({
      id: name,
      name,
      tone: "none",
      repository: "",
      port: "",
      tag: profile ? `Held at ${tag}, but not in the profile` : `Held at ${tag}`,
    }));
  return [...rows, ...rest];
}

// ---- tags ----

/** How the server finds the images of a branch: a service without one takes its image from a fallback branch. */
export const BRANCH_NOTE =
  "Seedpod uses the images of this branch, unless the profile sets another. A service with none gets an image from the profile's fallback branches.";

/** The address the server asks for when a tag is held. It puts no organisation in front of the repository. */
export function imageNote(repository, tag) {
  const unsure = repository.includes("/")
    ? ""
    : " That address has no organisation name, so an image of your own organisation is not found there.";
  return `Seedpod asks for ghcr.io/${repository}:${tag}.${unsure}`;
}

/**
 * Which services get a tag field, and which typed or stored tags the profile has no service for. A service with an
 * external image is offered only when a tag is held for it already, so that it can be removed.
 */
export function tagFields(profile, tags, stored = {}) {
  const services = profile?.services || [];
  const shown = services.filter((service) => !service.external || stored[service.name]);
  const dropped = Object.entries(tags).filter(([name, tag]) => tag.trim() && !shown.some((s) => s.name === name));
  return { shown, dropped };
}

/** The held tags to send: trimmed, and only those that `tagFields` shows a field for. */
function keptTags(profile, tags, stored) {
  const names = new Set(tagFields(profile, tags, stored).shown.map((service) => service.name));
  return Object.fromEntries(
    Object.entries(tags)
      .map(([name, tag]) => [name, tag.trim()])
      .filter(([name, tag]) => tag && names.has(name)),
  );
}

// ---- create and change ----

export const formValues = (preset) => ({
  name: preset?.name || "",
  description: preset?.description || "",
  profile: preset?.profile_name || "",
  provider: preset?.default_provider || "",
  branch: preset ? preset.default_branch || "" : DEFAULT_BRANCH,
  ttl: preset?.default_ttl_hours ? String(preset.default_ttl_hours) : "",
  tags: tagsOf(preset?.service_overrides),
});

export const isDirty = (values, initial) => JSON.stringify(values) !== JSON.stringify(initial);

function ttlError(text) {
  const hours = Number(text);
  return Number.isInteger(hours) && hours >= 1 && hours <= MAX_TTL ? "" : `Enter whole hours, from 1 to ${MAX_TTL}.`;
}

/** The errors of the fields, by field. `tags` holds those of the tag fields, by service. */
export function checkForm(values, profile, stored) {
  const errors = {};
  const name = values.name.trim();
  if (!name) errors.name = "Enter a name.";
  else if (name.length > 100) errors.name = "Use at most 100 characters.";
  if (!values.profile) errors.profile = "Choose a profile.";
  if (values.ttl.trim() && ttlError(values.ttl)) errors.ttl = ttlError(values.ttl);
  const bad = Object.entries(keptTags(profile, values.tags, stored)).filter(([, tag]) => !TAG.test(tag));
  if (bad.length) errors.tags = Object.fromEntries(bad.map(([service]) => [service, "This is not an image tag."]));
  return errors;
}

export function createBody(values, profile) {
  const tags = keptTags(profile, values.tags);
  return {
    name: values.name.trim(),
    profile_name: values.profile,
    description: values.description.trim() || null,
    default_branch: values.branch.trim() || null,
    default_ttl_hours: values.ttl.trim() ? Number(values.ttl) : null,
    default_provider: values.provider || null,
    service_overrides: Object.keys(tags).length ? overridesOf(tags) : null,
  };
}

/**
 * Only what was changed, so that a change someone else made to another field stays. The server reads `null` as "no
 * change", so a field is cleared with an empty value. Without the profile the tags are not sent.
 */
export function changeBody(preset, values, profile) {
  const was = formValues(preset);
  const body = {};
  const changed = (field, key, value) => {
    if (values[field].trim() !== was[field].trim()) body[key] = value;
  };
  changed("name", "name", values.name.trim());
  changed("description", "description", values.description.trim());
  changed("profile", "profile_name", values.profile);
  changed("provider", "default_provider", values.provider);
  changed("branch", "default_branch", values.branch.trim());
  changed("ttl", "default_ttl_hours", Number(values.ttl));
  if (profile) {
    const tags = keptTags(profile, values.tags, was.tags);
    const sorted = (object) => JSON.stringify(Object.entries(object).sort());
    if (sorted(tags) !== sorted(was.tags)) body.service_overrides = overridesOf(tags);
  }
  return body;
}

// ---- deploy ----

export const deployValues = (preset) => ({
  branch: preset.default_branch || DEFAULT_BRANCH,
  provider: "",
  ttl: String(preset.default_ttl_hours || DEFAULT_TTL),
  restore: false,
  mode: "specific",
  snapshot: "",
  services: null, // the ones that are chosen for the person
  replace: false,
  fromBranch: "",
  maxAge: "7",
});

export const repositoryOf = (preset) => `preset:${preset.name}`;
export const branchOf = (preset, values) => values.branch.trim() || preset.default_branch || DEFAULT_BRANCH;

/**
 * Where a deploy goes, by the server's rule: to the active cluster with this preset's name, branch and environment,
 * else to a new one. `kind` is "reuse", "second" (one is still being created, and is not used) or "new".
 */
export function deployTarget(preset, branch, clusters) {
  const same = clusters.filter(
    (row) => row.repository === repositoryOf(preset) && row.branch === branch && row.environment === preset.environment,
  );
  const active = same.find((row) => row.status === "active");
  if (active) return { kind: "reuse", cluster: active };
  const coming = same.find((row) => ["new", "provisioning"].includes(row.status));
  return coming ? { kind: "second", cluster: coming } : { kind: "new" };
}

const REJECTED = "If an image cannot be found, the deployment is rejected, but a new cluster is still created.";

export function targetText(target, branch, held) {
  if (target.kind === "reuse") {
    return `This deploys to ${target.cluster.slug}, which is running for branch ${branch}. It replaces what runs there, and jobs run again. You cannot undo this.`;
  }
  const first =
    target.kind === "second"
      ? `${target.cluster.slug} is still being created for this branch and is not used, so Seedpod creates a second cluster.`
      : "Seedpod creates a new cluster.";
  return `${first} It can cost money until it is destroyed. ${REJECTED}${held ? " Held tags are not checked." : ""}`;
}

export const unknownTargetText = (message) =>
  `Seedpod could not check for a running cluster: ${sentence(message)} If there is one, this replaces what runs there. If not, it creates one, which can cost money.`;

export function checkDeploy(values, { needsProvider, reuse, mayOverwrite, snapshot, chosen = [] }) {
  const errors = {};
  if (needsProvider && !values.provider) errors.provider = "Choose a provider. The profile has none.";
  if (!reuse && ttlError(values.ttl)) errors.ttl = ttlError(values.ttl);
  if (values.restore && values.mode === "specific") {
    if (!snapshot) errors.snapshot = "Choose a snapshot.";
    else if (!chosen.length) errors.services = "Choose at least one database.";
  }
  if (values.restore && mayOverwrite && !values.replace) errors.replace = "Tick this to deploy with the data.";
  if (values.restore && values.mode === "latest" && values.maxAge.trim()) {
    const days = Number(values.maxAge);
    if (!(Number.isInteger(days) && days >= 1)) errors.maxAge = "Enter whole days, 1 or more, or nothing for any age.";
  }
  return errors;
}

function restoreBody(values, snapshot, chosen) {
  if (!values.restore) return null;
  if (values.mode === "latest") {
    return {
      restore_from_latest: {
        branch: values.fromBranch.trim() || null,
        max_age_days: values.maxAge.trim() ? Number(values.maxAge) : null,
      },
    };
  }
  // Without a list the server restores every database, and refuses when it has no command for one.
  const all = chosen.length === (snapshot?.services || []).length;
  return { restore_from_snapshot: values.snapshot, ...(!all && { services: chosen }) };
}

/** A cluster that is used again keeps its own provider and time limit, so those are not sent. */
export function deployBody(preset, values, { reuse, snapshot, chosen }) {
  return {
    branch: branchOf(preset, values),
    provider_override: (!reuse && values.provider) || null,
    ttl_hours: reuse ? null : Number(values.ttl),
    data_initialization: restoreBody(values, snapshot, chosen),
  };
}

export const snapshotLabel = (snapshot) =>
  `${snapshot.name} (${snapshot.branch || "no branch"}, ${formatBytes(snapshot.total_size_bytes)})`;

/**
 * What an answer to a deploy means: `{failure}` when nothing was made, else `{id}` of the new deployment, which may be
 * a rejected one. Its own panel says so.
 */
export function deployOutcome(result) {
  if (result.status === "manifest_resolution_failed" && !result.cluster_id) {
    return { failure: "Nothing was made. The deployment profile could not be loaded." };
  }
  return { id: result.deployment_id };
}

export const deleteText = () => "You cannot undo this. Its clusters and deployments stay, and a running cluster keeps running until its time ends.";

/** After a failure with no answer, or 500 and up, the server may have done some or all of it. */
export const unsure = (failure) => !failure.status || failure.status >= 500;
export const deployFailure = (failure) =>
  unsure(failure)
    ? `${sentence(failure.message)} Seedpod may have started it. Look in Deployments and Fleet before you try again.`
    : failure.message;
