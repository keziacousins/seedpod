/** Times and sentences as the pages write them. No clock in here: `now` is in ms. */
import { formatDuration, parseUTC } from "./time-utils.js";

const MINUTE = 60000;
const SOON = 60; // minutes: less time left than this is a warning

/** The minutes until a time, or null when there is none. */
export function minutesLeft(iso, now) {
  const date = parseUTC(iso);
  return date ? (date.getTime() - now) / MINUTE : null;
}

/** 402.9 -> "6h 42m", 42 -> "42m", and "Expired" once it has passed. Seconds never show (W2). */
export function formatLeft(minutes) {
  if (minutes <= 0) return "Expired";
  const whole = Math.floor(minutes);
  if (whole < 1) return "Under 1m";
  if (whole < 60) return `${whole}m`;
  return `${Math.floor(whole / 60)}h ${String(whole % 60).padStart(2, "0")}m`;
}

/** `{left, leftMinutes, leftTone}` for a row, or for a fact in a panel. `never` is the text when there is no end. */
export function timeLeft(iso, now, never = "Never") {
  const minutes = minutesLeft(iso, now);
  if (minutes === null) return { left: never, leftMinutes: never ? Infinity : null };
  return { left: formatLeft(minutes), leftMinutes: minutes, leftTone: minutes < SOON ? "warn" : undefined };
}

/** "20 Dec 2026, 09:25", in the time of the browser. */
export function formatWhen(iso) {
  const date = parseUTC(iso);
  if (!date) return "";
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return `${day}, ${date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

/** How long ago, in its largest unit: "5h ago". */
export function formatAgo(iso, now) {
  const minutes = minutesLeft(iso, now);
  if (minutes === null) return "Never";
  return minutes > -1 ? "Just now" : `${formatDuration(-minutes * 60).split(" ")[0]} ago`;
}

/** A sentence from the API as the end of ours, with one full stop. */
export const sentence = (text) => `${String(text).replace(/[.\s]+$/, "")}.`;
