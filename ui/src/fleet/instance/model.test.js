import { describe, expect, it } from "vitest";
import { checkForm, createBody, failureTitle, formValues, isDirty, renewal, renewText, templateProblem } from "./model.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-12-22T12:00:00+00:00");
const at = (hours) => new Date(NOW + hours * HOUR).toISOString();
const lease = (expires, hard) => ({ slug: "build-2", lease_seconds: 8 * 3600, expires_at: at(expires), hard_expires_at: at(hard) });

describe("renewal, as the server decides it", () => {
  it("gives a whole lease from now", () => {
    expect(renewal(lease(2, 20), NOW)).toEqual({ kind: "full", ends: NOW + 8 * HOUR });
    expect(renewText(lease(2, 20), NOW)).toContain("8h from now");
  });
  it("is cut short by the hard limit", () => {
    expect(renewal(lease(2, 3), NOW)).toEqual({ kind: "cut", ends: NOW + 3 * HOUR });
    expect(renewText(lease(2, 3), NOW)).toContain("in 3h, not 8h from now");
  });
  it("adds nothing at the hard limit, or right after a renewal", () => {
    expect(renewal(lease(3, 3), NOW)).toMatchObject({ kind: "nothing", atLimit: true });
    expect(renewText(lease(3, 3), NOW)).toContain("which is the hard limit");
    expect(renewal(lease(8, 20), NOW)).toMatchObject({ kind: "nothing", atLimit: false });
  });
  it("cannot revive a lease that is over", () => {
    expect(renewal(lease(0, 20), NOW).kind).toBe("over");
    expect(renewText(lease(-1, 20), NOW)).toContain("cannot be renewed");
  });
});

it("names the failure by the state", () => {
  expect(failureTitle("destroy-failed")).toBe("Destroy failed");
  expect(failureTitle("failed")).toBe("Instance failed");
  expect(failureTitle("destroying")).toBe("Last failure");
});

const size = (name, hourly_price) => ({ name, vcpu: 2, memory_mb: 4096, hourly_price });
const template = (name, environment, sizes, lease_seconds = 8 * 3600) => ({
  ...{ name, environment, sizes, lease_seconds },
  max_lifetime_seconds: 24 * 3600,
});
const TEMPLATES = [
  template("worker", null, [size("free", null), size("small", 0), size("large", 1)]),
  template("project", "proj", [size("medium", 1)], 5000),
  template("unpriced", null, [size("x", null)]),
];
const ENVIRONMENTS = [{ name: "staging" }, { name: "ephemeral" }, { name: "proj" }];
const NONE = { template: null, size: null, environment: null, lease: null, name: "", key: "" };
const KEY = "ssh-ed25519 AAAAC3Nza me@exampleco";

describe("the create form", () => {
  it("starts with the first priced size, and ephemeral", () => {
    expect(formValues(NONE, TEMPLATES, ENVIRONMENTS)).toEqual({
      ...{ template: "worker", size: "small", environment: "ephemeral", lease: "8", name: "", key: "" },
    });
  });
  it("takes the environment of a project template, and gives the choice back after it", () => {
    const chosen = { ...NONE, environment: "staging" };
    expect(formValues({ ...chosen, template: "project" }, TEMPLATES, ENVIRONMENTS).environment).toBe("proj");
    expect(formValues({ ...chosen, template: "worker" }, TEMPLATES, ENVIRONMENTS).environment).toBe("staging");
  });
  it("says why a template cannot be chosen", () => {
    expect(templateProblem(TEMPLATES[2], ENVIRONMENTS)).toBe("No size has a price");
    expect(templateProblem(TEMPLATES[1], [{ name: "staging" }])).toBe("Your key has no access to proj");
    expect(templateProblem(TEMPLATES[0], ENVIRONMENTS)).toBeUndefined();
  });
  it("is dirty only after a change that shows", () => {
    expect(isDirty(NONE, TEMPLATES, ENVIRONMENTS)).toBe(false);
    expect(isDirty({ ...NONE, template: "worker", size: "small" }, TEMPLATES, ENVIRONMENTS)).toBe(false);
    expect(isDirty({ ...NONE, size: "large" }, TEMPLATES, ENVIRONMENTS)).toBe(true);
    expect(isDirty({ ...NONE, name: "a" }, TEMPLATES, ENVIRONMENTS)).toBe(true);
  });
  it("checks what it can", () => {
    const good = { name: "build-3", lease: "24", key: `  ${KEY}\n`, size: "small" };
    expect(checkForm(good, TEMPLATES[0])).toEqual({});
    expect(Object.keys(checkForm({ name: "", lease: "0", key: "", size: "" }, TEMPLATES[0]))).toEqual(["name", "size", "lease", "key"]);
    for (const name of ["Build", "a--b", "-a", "a".repeat(50), "12345678-1234-1234-1234-123456789012"]) {
      expect(checkForm({ ...good, name }, TEMPLATES[0]).name).toBeTruthy();
    }
    expect(checkForm({ ...good, lease: "24.5" }, TEMPLATES[0]).lease).toContain("24 hours or fewer");
    for (const key of ["hello", `${KEY}\n${KEY}`]) expect(checkForm({ ...good, key }, TEMPLATES[0]).key).toBeTruthy();
  });
  it("sends seconds, and an untouched lease to the second", () => {
    const values = { ...formValues(NONE, TEMPLATES, ENVIRONMENTS), name: "n", key: ` ${KEY} ` };
    expect(createBody({ ...values, lease: "1.5" }, { ...NONE, lease: "1.5" }, TEMPLATES[0])).toMatchObject({ lease_seconds: 5400, ssh_public_key: KEY, slug: "n" });
    expect(createBody(values, NONE, TEMPLATES[1]).lease_seconds).toBe(5000);
  });
});
