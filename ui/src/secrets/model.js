/** What the Secrets page shows and says, with no IO. `now` is in ms. A value never comes in here. */
import { formatAgo, formatWhen } from "../lib/format.js";

/** A shown value is hidden again after this long. */
export const HIDE_AFTER_MS = 60000;

export function secretRows(secrets, now) {
  return (secrets || []).map((secret) => ({
    id: secret.key_name,
    name: secret.key_name,
    tone: "none",
    environment: secret.environment,
    made: formatAgo(secret.created_at, now),
    madeAt: secret.created_at,
    madeWhen: formatWhen(secret.created_at),
    changed: formatAgo(secret.updated_at, now),
    changedAt: secret.updated_at,
    changedWhen: formatWhen(secret.updated_at),
    keyClass: secret.key_class,
  }));
}

/**
 * The environment of the list: what the URL says, else that of the open secret, else "ephemeral" where the key has it,
 * else the first one. null when none is known.
 */
export function chooseEnvironment({ show, open, environments }) {
  if (show) return show;
  if (open) return open;
  const names = (environments || []).map(({ name }) => name);
  return (names.includes("ephemeral") ? "ephemeral" : names[0]) || null;
}

/** The groups of the list: the environments of the key, and the one that is asked for if it is not among them. */
export function environmentGroups(environments, chosen) {
  const groups = [...(environments || [])];
  if (chosen && !groups.some(({ name }) => name === chosen)) groups.push({ name: chosen });
  return groups;
}

/** The API can only reach a secret by name in the path of a URL, where a "/" ends the name. */
export const unreachable = (name) => name.includes("/") || name === "." || name === "..";

export function nameError(name) {
  if (!name) return "Give the secret a name.";
  if (name.length > 255) return "Use at most 255 characters.";
  if (unreachable(name)) return 'Do not use "/", or "." or ".." alone. Seedpod could not show or delete the secret.';
  return "";
}

export const changeText = (environment) =>
  `This replaces the value stored in ${environment}, and it cannot be undone. Running clusters and instances keep the old value. A new deployment takes the new one, but Redeploy uses the old one again.`;

export const deleteText = (environment) =>
  `This removes it from ${environment} and cannot be undone. Running clusters and instances keep their copy, and Redeploy of an earlier deployment still uses it. A new deployment or instance that needs it fails.`;
