import { describe, expect, it } from "vitest";
import { formatAgo, formatLeft, timeLeft } from "./format.js";

const now = Date.parse("2026-12-22T09:25:00+00:00");
const inMinutes = (minutes) => new Date(now + minutes * 60000).toISOString();

describe("W2: time left", () => {
  it.each([[-1, "Expired"], [0, "Expired"], [0.5, "Under 1m"], [42.9, "42m"], [60, "1h 00m"], [399, "6h 39m"], [4320, "72h 00m"]])("%s minutes", (minutes, text) => {
    expect(formatLeft(minutes)).toBe(text);
  });

  it("warns under an hour, and sorts no end after every end", () => {
    expect(timeLeft(inMinutes(42), now)).toEqual({ left: "42m", leftMinutes: 42, leftTone: "warn" });
    expect(timeLeft(inMinutes(90), now).leftTone).toBeUndefined();
    expect(timeLeft(null, now)).toEqual({ left: "Never", leftMinutes: Infinity });
    expect(timeLeft(null, now, "")).toEqual({ left: "", leftMinutes: null });
  });

  it("says how long ago", () => {
    expect([formatAgo(inMinutes(-0.5), now), formatAgo(inMinutes(-310), now), formatAgo(null, now)]).toEqual(["Just now", "5h ago", "Never"]);
  });
});
