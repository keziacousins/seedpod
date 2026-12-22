/** What the API keys page shows, says and sends, with no IO. `now` is in ms. A key itself never comes in here. */
import { formatAgo, formatLeft, formatWhen, minutesLeft, sentence } from "../lib/format.js";
import { parseUTC } from "../lib/time-utils.js";

export const day = (iso) => formatWhen(iso).split(",")[0];

export const keyName = (key) => key.username || `Key ${key.id}`;
export const environmentName = (environment) => (environment === "all" ? "All" : environment);

export function keyState(key) {
  if (!key.is_active) return { tone: "idle", state: "Revoked" };
  if (!key.is_valid) return { tone: "warn", state: "Expired" };
  return { tone: "ok", state: "Active" };
}

/** "2 Mar 2027 (in 70 days)", "Expired 1 Jan 2026", or "Never". */
export function expiryText(iso, now) {
  const minutes = minutesLeft(iso, now);
  if (minutes === null) return "Never";
  if (minutes <= 0) return `${day(iso)} (expired)`;
  // Days are rounded, so that a key for a year says 365d when it is new.
  const left = minutes >= 1440 ? `${Math.round(minutes / 1440)}d` : formatLeft(minutes).replace("Under", "under");
  return `${day(iso)} (in ${left})`;
}

export function keyRows(keys, now) {
  return (keys || []).map((key) => ({
    id: String(key.id),
    name: keyName(key),
    sub: `Key ${key.id}`,
    ...keyState(key),
    environment: environmentName(key.environment),
    permissions: key.permissions,
    used: formatAgo(key.last_used_at, now),
    usedAt: key.last_used_at,
    expires: key.expires_at ? day(key.expires_at) : "Never",
    expiresAt: key.expires_at || "9999",
    record: key,
  }));
}

// ---- who can manage keys ----

/** The server asks both of these for everything about keys: `*`, and no one environment. */
export const managesKeys = (key) => key.permissions.includes("*") && key.environment === "all";
const usableAdmin = (key) => key.is_valid && managesKeys(key);

/**
 * What a key is to the management of keys. The API does not say which key you use. It must be one that can manage keys,
 * or this page would not load, so:
 * "only": the one such key, so it is yours. "one": one of several, so it may be yours. "not": it cannot be yours, or it
 * no longer works. "unknown": the other keys could not be read.
 */
export function adminStanding(key, keys) {
  if (!usableAdmin(key)) return "not";
  if (!keys) return "unknown";
  return keys.some((other) => other.id !== key.id && usableAdmin(other)) ? "one" : "only";
}

export const NO_WAY_BACK = "Only a change to the server's database can bring this back.";

export function revokeText(key, standing) {
  const stream = holds(key.permissions, "events:stream") ? " A live event stream that it has open now stays open." : "";
  if (standing === "only") {
    return `This is the only key that can manage keys, and you are logged in with it. After this nobody can create or revoke keys. Only a change to the server's database can undo it.${stream}`;
  }
  const refused = "Whatever uses this key is refused from its next request. This cannot be undone.";
  if (standing === "one") {
    return `${refused} If you are logged in with it, you are logged out at once: Seedpod does not say which key you use.${stream}`;
  }
  if (standing === "unknown") {
    return `${refused} The other keys could not be read, so this may be your own key, or the last one that can manage keys.${stream}`;
  }
  return `${refused}${stream}`;
}

// ---- permissions ----

// Where the words of GET /api/permissions say less than the server allows.
const TRUER = {
  "*": "Everything, also creating and revoking keys",
  "secrets:read": "List secrets and show their values",
  "secrets:create": "Add secrets and change their values",
  "secrets:*": "All secret permissions, values included",
};

export function describePermission(permission, descriptions, environment = "all") {
  if (permission === "*" && environment !== "all") return `Everything in ${environment}, and reading the config. Not keys.`;
  return TRUER[permission] || descriptions?.[permission] || "";
}

/** Routes that need a key for all environments (`all_environments=True` in the server). */
const EVERY_ENVIRONMENT = ["config:reload"];

export const unavailable = (permission, environment) =>
  environment !== "all" && EVERY_ENVIRONMENT.includes(permission) ? "Needs a key for all environments" : "";

const holds = (granted, permission) =>
  granted.includes("*") || granted.includes(permission) || granted.includes(`${permission.split(":")[0]}:*`);

/** The category wildcard or `*` that already gives a permission, or "". */
export function coveredBy(permission, granted) {
  if (permission === "*") return "";
  if (granted.includes("*")) return "*";
  const wildcard = `${permission.split(":")[0]}:*`;
  return permission !== wildcard && granted.includes(wildcard) ? wildcard : "";
}

const POWERS = [
  ["secrets:read", "read secret values"],
  ["kubeconfig:read", "take admin access to clusters"],
  ["clusters:delete", "destroy clusters"],
  ["snapshots:delete", "delete snapshots"],
  ["secrets:delete", "delete secrets"],
  ["secrets:create", "change secret values"],
  ["snapshots:create", "replace a cluster's data with a snapshot"],
  ["deployments:create", "start clusters, which cost money"],
];

const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

/** What a set of permissions can do that is worth a second look, or "". */
export function powerText(granted, environment) {
  if (granted.includes("*")) {
    return environment === "all"
      ? "A key with * can do everything: read secret values, destroy clusters, and create or revoke keys."
      : `A key with * can do everything in ${environment}: read its secret values and destroy its clusters.`;
  }
  const found = POWERS.filter(([permission]) => holds(granted, permission)).map(([, words]) => words);
  return found.length ? `This key can ${list(found)}.` : "";
}

// ---- forms ----

/** The server may have done it: no answer came, or one that does not say. */
export const unsure = (failure) => !failure.status || failure.status >= 500;

export const MAYBE_MADE = "No answer came. The key may have been made. Check the list, and revoke it if it is there.";

/** For a change to a key whose dialog or form is gone, or whose answer did not come. */
export function failureText(failure, { failed, maybe }) {
  return unsure(failure) ? `No answer came. ${maybe}` : `${failed}: ${sentence(failure.message)}`;
}

export const EXPIRIES = [
  { value: "720", label: "30 days" },
  { value: "2160", label: "90 days" },
  { value: "4380", label: "6 months" },
  { value: "8760", label: "1 year" },
  { value: "", label: "Never" },
];

export function createErrors({ username, permissions }) {
  return {
    username: username.trim() ? "" : "Give the key a name.",
    permissions: permissions.length ? "" : "Choose at least one permission.",
  };
}

export function createBody({ username, environment, expires, description, permissions }) {
  return {
    username: username.trim(),
    environment: environment === "all" ? null : environment,
    description: description.trim() || null,
    expires_hours: expires ? Number(expires) : null,
    permissions: permissions.filter((permission) => !unavailable(permission, environment)),
  };
}

/** `when` is the value of a `datetime-local` field, in the time of the browser. */
export function expiryError(when, now) {
  if (!when) return "";
  const time = new Date(when).getTime();
  if (Number.isNaN(time)) return "This is not a date and time.";
  return time <= now ? "Choose a time in the future. To stop a key now, revoke it." : "";
}

/** Only what was changed. The server needs a time zone: without one it fails. */
export function updateBody(key, { description, when }) {
  const body = {};
  if (description !== (key.description || "")) body.description = description;
  if (when) body.expires_at = new Date(when).toISOString();
  return body;
}

export const isExpired = (key, now) => Boolean(key.expires_at) && parseUTC(key.expires_at).getTime() <= now;
