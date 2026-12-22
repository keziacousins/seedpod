/** What the API keys page shows, says and sends, with no IO. `now` is in ms. A key itself never comes in here. */
import { formatAgo, formatWhen, minutesLeft } from "../lib/format.js";
import { formatDuration, parseUTC } from "../lib/time-utils.js";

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
  const left = formatDuration(minutes * 60).split(" ");
  return `${day(iso)} (in ${left.slice(0, left[0].endsWith("d") ? 1 : 2).join(" ").replace(/ \d+s$/, "")})`;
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

export const NO_WAY_BACK =
  "The server will not make a new admin key while the old one is stored, so only a change to its database can bring this back.";

export function revokeText(key, standing) {
  if (standing === "only") {
    return `This is the only key that can manage keys, so it is the one you are logged in with. After this nobody can create or revoke keys, and it cannot be undone. ${NO_WAY_BACK}`;
  }
  const refused = "Whatever uses this key is refused from its next request. This cannot be undone.";
  if (standing === "one") {
    return `${refused} If you are logged in with it, you are logged out at once: Seedpod does not say which key you use.`;
  }
  if (standing === "unknown") {
    return `${refused} The other keys could not be read, so this may be your own key, or the last one that can manage keys.`;
  }
  const stream = key.permissions.some((p) => p === "*" || p === "events:stream");
  return stream ? `${refused} A live event stream that it has open now stays open.` : refused;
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
  if (permission === "*" && environment !== "all") return `Everything in ${environment}. Not keys or config`;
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
  ["instances:delete", "destroy its own instances", true],
  ["snapshots:delete", "delete snapshots"],
  ["secrets:delete", "delete secrets"],
  ["secrets:create", "change secret values"],
];

const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

/** What a set of permissions can do that is worth a second look, or "". */
export function powerText(granted, environment) {
  if (granted.includes("*")) {
    return environment === "all"
      ? "A key with * can do everything: read secret values, destroy clusters, and create or revoke keys."
      : `A key with * can do everything in ${environment}: read its secret values and destroy its clusters.`;
  }
  const found = POWERS.filter(([permission, , minor]) => !minor && holds(granted, permission)).map(([, words]) => words);
  return found.length ? `This key can ${list(found)}.` : "";
}

// ---- forms ----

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
