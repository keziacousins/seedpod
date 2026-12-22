/** What the instance panel and the create form work out. No requests and no clock in here. */
import { formatDuration, parseUTC } from "../../lib/time-utils.js";

const HOUR = 3600;

/** "22 Dec 2026, 14:05", in the browser's own zone. */
export function formatExact(iso) {
  const date = parseUTC(iso);
  if (!date) return "";
  return date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export const gib = (memory_mb) => `${Math.round((memory_mb / 1024) * 10) / 10} GB`;
export const price = (hourly) => (hourly === null || hourly === undefined ? "" : `$${hourly}/h`);
export const sizeText = ({ size, vcpu, memory_mb }) => `${size}, ${vcpu} vCPU, ${gib(memory_mb)}`;

/**
 * What a renewal would do now, as `seedpod/core/machine.py` decides it: the lease then ends `lease_seconds` from now, or
 * at the hard limit if that is sooner. It is refused when the lease is over, or when that would not be later.
 */
export function renewal({ lease_seconds, expires_at, hard_expires_at }, now) {
  const full = now + lease_seconds * 1000;
  const hard = parseUTC(hard_expires_at)?.getTime() ?? Infinity;
  const current = parseUTC(expires_at)?.getTime() ?? Infinity;
  const ends = Math.min(full, hard);
  if (now >= current) return { kind: "over", ends: current };
  if (ends <= current) return { kind: "nothing", ends: current, atLimit: current >= hard };
  return { kind: full > hard ? "cut" : "full", ends };
}

/** The text of the renew dialog (F3). */
export function renewText(instance, now) {
  const { kind, ends, atLimit } = renewal(instance, now);
  const at = (ms) => formatExact(new Date(ms).toISOString());
  const left = (ms) => formatDuration(Math.floor((ms - now) / 60000) * 60);
  const lease = formatDuration(instance.lease_seconds);
  const limit = formatExact(instance.hard_expires_at);
  const start = `Seedpod destroys ${instance.slug} when its lease ends.`;
  if (kind === "over") return `${start} The lease ended at ${at(ends)}, so it cannot be renewed.`;
  if (kind === "nothing") {
    const why = atLimit ? "which is the hard limit" : "which is as late as a renewal now could set it";
    return `${start} Renewing would add no time. The lease already ends at ${at(ends)}, ${why}.`;
  }
  if (kind === "cut") {
    return `${start} The hard limit cuts this short: the new lease ends at ${at(ends)}, in ${left(ends)}, not ${lease} from now. It cannot be renewed past that.`;
  }
  return `${start} The new lease ends at ${at(ends)}, ${lease} from now. The hard limit is ${limit}. You cannot shorten a lease again.`;
}

/** The title of the failure banner (S6). */
export function failureTitle(status) {
  if (status === "destroy-failed") return "Destroy failed";
  if (status === "failed") return "Instance failed";
  return "Last failure";
}

// ---- the create form ----

/** The rules of `CreateInstanceRequest` in `seedpod/api/routers/instances.py`, and of the boot payload's key. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SSH_KEY = /^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com) [A-Za-z0-9+/]+={0,3}(?: [ -~]*)?$/;
const NAME_MAX = 49;

export const hoursText = (seconds) => String(Math.round((seconds / HOUR) * 100) / 100);

const priced = (template) => template?.sizes.find((size) => size.hourly_price !== null && size.hourly_price !== undefined);

/** Why a template cannot be chosen, or undefined. `environments` are those this key may use, or null if not known. */
export function templateProblem(template, environments) {
  if (!priced(template)) return "No size has a price";
  const own = template.environment;
  if (own && environments && !environments.some((env) => env.name === own)) return `Your key has no access to ${own}`;
  return undefined;
}

/**
 * The form as it is shown. `choices` holds only what the person changed (null or "" otherwise), so that another template
 * brings its own size, lease and environment.
 */
export function formValues(choices, templates, environments) {
  const usable = templates.find((t) => !templateProblem(t, environments));
  const template = templates.find((t) => t.name === choices.template) || usable || templates[0];
  const size = template?.sizes.find((z) => z.name === choices.size) || priced(template);
  const usual = environments?.find((env) => env.name === "ephemeral") || environments?.[0];
  return {
    template: template?.name || "",
    size: size?.name || "",
    environment: template?.environment || choices.environment || usual?.name || "",
    lease: choices.lease ?? (template ? hoursText(template.lease_seconds) : ""),
    name: choices.name,
    key: choices.key,
  };
}

/** True once something differs from what the form opened with: Escape then keeps it open (K2). */
export function isDirty(choices, templates, environments) {
  const none = { template: null, size: null, environment: null, lease: null, name: "", key: "" };
  const now = formValues(choices, templates, environments);
  const start = formValues(none, templates, environments);
  return Object.keys(start).some((key) => now[key] !== start[key]);
}

/** `{field: message}` for what the API would refuse and the form can see. */
export function checkForm(values, template) {
  const errors = {};
  const { name, lease, key, size } = values;
  if (!name) errors.name = "Enter a name.";
  else if (name.length > NAME_MAX) errors.name = `Use ${NAME_MAX} characters or fewer.`;
  else if (!SLUG.test(name)) errors.name = "Use lower case letters and numbers, with single hyphens between them.";
  else if (UUID.test(name)) errors.name = "A name cannot have the shape of an ID.";
  if (!size) errors.size = "This template has no size with a price.";
  const hours = Number(lease);
  if (!(Math.round(hours * HOUR) > 0)) errors.lease = "Enter a number of hours above 0.";
  else if (template && Math.round(hours * HOUR) > template.max_lifetime_seconds) {
    errors.lease = `Enter ${hoursText(template.max_lifetime_seconds)} hours or fewer. This template allows no more.`;
  }
  const trimmed = key.trim();
  if (!trimmed) errors.key = "Paste a public key. Without it you cannot sign in to the machine.";
  else if (!SSH_KEY.test(trimmed)) errors.key = "Paste one public key on one line, such as ssh-ed25519 AAAA...";
  return errors;
}

/** The body of `POST /api/instances`. A lease nobody changed is sent as the template has it, to the second. */
export function createBody(values, choices, template) {
  return {
    slug: values.name,
    template: values.template,
    size: values.size,
    environment: values.environment,
    lease_seconds: choices.lease === null ? template.lease_seconds : Math.round(Number(values.lease) * HOUR),
    ssh_public_key: values.key.trim(),
  };
}
