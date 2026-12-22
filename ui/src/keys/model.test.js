import { describe, expect, it } from "vitest";
import {
  adminStanding,
  coveredBy,
  createBody,
  createErrors,
  describePermission,
  expiryError,
  expiryText,
  keyRows,
  keyState,
  powerText,
  revokeText,
  unavailable,
  unsure,
  updateBody,
} from "./model.js";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const key = (id, more) => ({ id, username: "ci", environment: "all", permissions: ["*"], is_active: true, is_valid: true, ...more });

describe("the state of a key", () => {
  it("is active, expired or revoked", () => {
    expect(keyState(key(1))).toEqual({ tone: "ok", state: "Active" });
    expect(keyState(key(1, { is_valid: false })).state).toBe("Expired");
    expect(keyState(key(1, { is_active: false, is_valid: false })).state).toBe("Revoked");
  });

  it("writes rows and expiry", () => {
    const [row] = keyRows([key(4, { username: "", expires_at: null, last_used_at: null })], NOW);
    expect(row).toMatchObject({ id: "4", name: "Key 4", sub: "Key 4", used: "Never", expires: "Never", environment: "All" });
    expect(expiryText(null, NOW)).toBe("Never");
    expect(expiryText("2027-03-02T12:00:00Z", NOW)).toBe("2 Mar 2027 (in 70d)");
    expect(expiryText("2026-12-22T15:30:00Z", NOW)).toBe("22 Dec 2026 (in 3h 30m)");
    expect(expiryText("2026-01-01T12:00:00Z", NOW)).toBe("1 Jan 2026 (expired)");
  });
});

describe("who can manage keys", () => {
  const admin = key(1);
  it("needs *, all environments and a key that works", () => {
    const others = [key(2, { environment: "staging" }), key(3, { is_valid: false }), key(4, { permissions: ["clusters:*"] })];
    expect(adminStanding(admin, [admin, ...others])).toBe("only");
    for (const other of others) expect(adminStanding(other, [admin, ...others])).toBe("not");
    expect(adminStanding(admin, [admin, key(5)])).toBe("one");
    expect(adminStanding(admin, null)).toBe("unknown");
  });

  it("says what revoking does, and never guesses whose key it is", () => {
    expect(revokeText(admin, "only")).toContain("Only a change to the server's database");
    expect(revokeText(admin, "one")).toContain("does not say which key you use");
    expect(revokeText(admin, "unknown")).toContain("could not be read");
    const plain = revokeText(key(2, { permissions: ["clusters:read"] }), "not");
    expect(plain).toBe("Whatever uses this key is refused from its next request. This cannot be undone.");
    expect(revokeText(key(2, { permissions: ["events:stream"] }), "not")).toContain("stays open");
  });
});

describe("permissions", () => {
  it("says more than the server's words where they say too little", () => {
    expect(describePermission("secrets:read", { "secrets:read": "metadata only, not values" })).toBe("List secrets and show their values");
    expect(describePermission("clusters:read", { "clusters:read": "View clusters" })).toBe("View clusters");
    expect(describePermission("*", {}, "staging")).toBe("Everything in staging, and reading the config. Not keys.");
    expect(describePermission("new:thing", {})).toBe("");
  });

  it("knows what a key for one environment cannot use", () => {
    expect(unavailable("config:reload", "staging")).toBe("Needs a key for all environments");
    expect(unavailable("config:reload", "all")).toBe("");
    expect(unavailable("config:read", "staging")).toBe("");
  });

  it("knows what a wildcard covers", () => {
    expect(coveredBy("clusters:read", ["clusters:*"])).toBe("clusters:*");
    expect(coveredBy("clusters:read", ["*"])).toBe("*");
    expect(coveredBy("clusters:*", ["clusters:*"])).toBe("");
  });

  it("names what is powerful", () => {
    expect(powerText(["deployments:read"], "all")).toBe("");
    expect(powerText(["secrets:*"], "all")).toBe("This key can read secret values, delete secrets and change secret values.");
    expect(powerText(["snapshots:create", "deployments:create"], "all")).toBe(
      "This key can replace a cluster's data with a snapshot and start clusters, which cost money.",
    );
    expect(powerText(["clusters:delete"], "all")).toBe("This key can destroy clusters.");
    expect(powerText(["*"], "all")).toContain("create or revoke keys");
    expect(powerText(["*"], "staging")).not.toContain("revoke");
  });
});

describe("what is sent", () => {
  const form = { username: " ci ", environment: "all", expires: "720", description: " ", permissions: ["config:reload"] };

  it("creates with a list of permissions", () => {
    expect(createBody(form)).toEqual({
      username: "ci",
      environment: null,
      description: null,
      expires_hours: 720,
      permissions: ["config:reload"],
    });
    expect(createBody({ ...form, environment: "staging", expires: "" })).toMatchObject({ environment: "staging", expires_hours: null, permissions: [] });
    expect(createErrors({ username: " ", permissions: [] })).toEqual({ username: "Give the key a name.", permissions: "Choose at least one permission." });
  });

  it("changes only what was changed, with a time zone", () => {
    const record = { description: null };
    expect(updateBody(record, { description: "", when: "" })).toEqual({});
    const body = updateBody(record, { description: "x", when: "2027-05-01T10:00" });
    expect(body.description).toBe("x");
    expect(body.expires_at).toMatch(/Z$/);
  });

  it("refuses a time that has passed", () => {
    expect(expiryError("", NOW)).toBe("");
    expect(expiryError("2026-01-01T00:00", NOW)).toContain("in the future");
    expect(expiryError("2027-01-01T00:00", NOW)).toBe("");
  });
});

describe("after the check of the pages", () => {
  it("rounds the days of an expiry, and shows no seconds", () => {
    const at = (ms) => expiryText(new Date(NOW + ms).toISOString(), NOW);
    expect(at(365 * 86400000 - 40000)).toContain("(in 365d)");
    expect(at(3 * 3600000 + 20000)).toContain("(in 3h 00m)");
    expect(at(30000)).toContain("(in under 1m)");
  });

  it("says that a stream stays open for every key that can have one", () => {
    const admin = { permissions: ["*"], environment: "all" };
    for (const standing of ["only", "one", "unknown", "not"]) expect(revokeText(admin, standing)).toContain("stays open");
  });

  it("knows when the server may have done it", () => {
    expect([undefined, 500, 503].map((status) => unsure({ status }))).toEqual([true, true, true]);
    expect([400, 403, 404, 422].map((status) => unsure({ status }))).toEqual([false, false, false, false]);
  });
});
