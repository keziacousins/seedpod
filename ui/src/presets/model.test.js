import { describe, expect, it } from "vitest";
import {
  changeBody,
  checkDeploy,
  checkForm,
  createBody,
  deleteText,
  deployBody,
  deployFailure,
  deployOutcome,
  deployTarget,
  deployValues,
  formValues,
  imageNote,
  presetFacts,
  presetRows,
  providerOf,
  serviceRows,
  tagFields,
  targetText,
  unknownTargetText,
} from "./model.js";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const service = (name, repository, external = false) => ({ name, repository, port: 80, external });
const PROFILE = {
  name: "stack",
  provider: "digitalocean",
  services: [service("api", "exampleco-api"), service("web", "exampleco/web"), service("postgres", "postgres", true)],
};
const PRESET = {
  id: "p1",
  name: "dev",
  description: "All of it",
  profile_name: "stack",
  environment: "ephemeral",
  service_overrides: { api: { tag: "1.0" } },
  default_branch: "main",
  default_ttl_hours: 8,
  default_provider: null,
  created_by: "sam",
  created_at: "2026-12-01T10:00:00+00:00",
  last_used_at: null,
  use_count: 0,
};
const values1e = deployValues(PRESET);
const facts = (preset, profile) => Object.fromEntries(presetFacts(preset, profile, NOW).map((f) => [f.label, f.value]));

describe("what is shown", () => {
  it("a row has the server's defaults where the preset has nothing", () => {
    const [row] = presetRows([{ ...PRESET, default_ttl_hours: 0, default_branch: "" }], [PROFILE], NOW);
    expect(row).toMatchObject({ tone: "none", ttl: "24h", hours: 24, provider: "digitalocean", used: "Never", usedAt: null, uses: 0 });
  });

  it("the preset's provider goes before the profile's", () => {
    expect(providerOf({ default_provider: "tart" }, PROFILE)).toEqual({ name: "tart", from: "preset" });
    expect(providerOf({}, PROFILE)).toEqual({ name: "digitalocean", from: "profile" });
    expect(providerOf({}, { provider: "unknown" })).toEqual({ name: "", from: "" });
    expect(facts(PRESET, { provider: "unknown" }).Provider).toBe("Chosen at deploy");
  });

  it("has every fact of the old page", () => {
    expect(facts({ ...PRESET, default_branch: null, default_ttl_hours: null }, PROFILE)).toMatchObject({
      Profile: "stack",
      Environment: "ephemeral",
      "Default branch": "main (default)",
      "Time to live": "24h (default)",
      Used: "0 times",
      "Last used": "Never",
      "Created by": "sam",
      ID: "p1",
      Description: "All of it",
    });
  });

  it("lists every service, and a held tag that the profile has no service for", () => {
    const rows = serviceRows({ ...PRESET, service_overrides: { api: { tag: "1.0" }, old: { tag: "2" } } }, PROFILE);
    expect(rows.map((row) => [row.name, row.tag])).toEqual([
      ["api", "Held at 1.0"],
      ["web", "From the branch"],
      ["postgres", "From the profile"],
      ["old", "Held at 2, but not in the profile"],
    ]);
    expect(serviceRows(PRESET).map((row) => row.tag)).toEqual(["Held at 1.0"]);
  });
});

describe("tags", () => {
  it("says the image the server asks for, with or without an owner in its repository", () => {
    expect(imageNote("exampleco/web", "1")).toBe("Seedpod asks for ghcr.io/exampleco/web:1.");
    expect(imageNote("exampleco-api", "1")).toBe("Seedpod asks for exampleco-api:1 of your organisation on ghcr.io.");
  });

  it("offers an external image only when a tag is held for it already", () => {
    expect(tagFields(PROFILE, {}).shown.map((s) => s.name)).toEqual(["api", "web"]);
    expect(tagFields(PROFILE, {}, { postgres: "16" }).shown.map((s) => s.name)).toEqual(["api", "web", "postgres"]);
  });

  it("names the tags that another profile has no service for", () => {
    const other = { services: [service("web", "exampleco/web")] };
    expect(tagFields(other, { api: "1.0", web: "2", gone: " " }).dropped).toEqual([["api", "1.0"]]);
    expect(createBody({ ...formValues(PRESET), tags: { api: "1.0", web: " 2 " } }, other).service_overrides).toEqual({
      web: { tag: "2" },
    });
  });
});

describe("create and change", () => {
  it("starts a new preset on main, and reads a stored one", () => {
    expect(formValues()).toMatchObject({ branch: "main", ttl: "", tags: {} });
    expect(formValues({ ...PRESET, default_ttl_hours: 0, default_branch: "" })).toMatchObject({ branch: "", ttl: "" });
  });

  it("checks the name, the profile, the time and the tags", () => {
    expect(checkForm({ ...formValues(), name: " " }, undefined)).toMatchObject({ name: "Enter a name.", profile: "Choose a profile." });
    expect(checkForm({ ...formValues(PRESET), name: "x".repeat(101) }, PROFILE).name).toContain("100");
    for (const ttl of ["0", "169", "1.5", "-1"]) expect(checkForm({ ...formValues(PRESET), ttl }, PROFILE).ttl).toContain("168");
    expect(checkForm({ ...formValues(PRESET), tags: { api: "a b" } }, PROFILE).tags).toEqual({ api: "This is not an image tag." });
    expect(checkForm(formValues(PRESET), PROFILE)).toEqual({});
  });

  it("keeps exactly the tags that have a field", () => {
    const external = { services: [service("api", "exampleco-api", true), service("web", "exampleco/web")] };
    const values = { ...formValues(), tags: { api: "1", web: "2" } };
    expect(tagFields(external, values.tags).dropped).toEqual([["api", "1"]]);
    expect(createBody(values, external).service_overrides).toEqual({ web: { tag: "2" } });
    // One that is stored already has a field, and stays.
    const preset = { ...PRESET, service_overrides: { api: { tag: "1" } } };
    expect(tagFields(external, { api: "1" }, { api: "1" }).dropped).toEqual([]);
    expect(changeBody(preset, formValues(preset), external)).toEqual({});
  });

  it("refuses a time that is not a number, and does not take it for the default", () => {
    expect(checkForm({ ...formValues(PRESET), ttl: "1e" }, PROFILE).ttl).toContain("168");
    expect(checkDeploy({ ...values1e, ttl: "1e" }, {}).ttl).toBeTruthy();
    expect(checkDeploy({ ...values1e, restore: true, mode: "latest", maxAge: "1e" }, {}).maxAge).toBeTruthy();
  });

  it("creates with null for what is left empty", () => {
    expect(createBody({ ...formValues(), name: " a ", profile: "stack", branch: "" }, PROFILE)).toEqual({
      name: "a",
      profile_name: "stack",
      description: null,
      default_branch: null,
      default_ttl_hours: null,
      default_provider: null,
      service_overrides: null,
    });
  });

  it("changes only what was changed", () => {
    expect(changeBody(PRESET, formValues(PRESET), PROFILE)).toEqual({});
    expect(changeBody(PRESET, { ...formValues(PRESET), name: "dev2" }, PROFILE)).toEqual({ name: "dev2" });
  });

  it("clears with empty values, because the server ignores null", () => {
    const preset = { ...PRESET, default_provider: "tart" };
    const cleared = { ...formValues(preset), description: "", branch: "", ttl: "", provider: "", tags: { api: "" } };
    expect(changeBody(preset, cleared, PROFILE)).toEqual({
      description: "",
      default_branch: "",
      default_ttl_hours: 0,
      default_provider: "",
      service_overrides: {},
    });
  });

  it("leaves the tags alone when the profile cannot be read", () => {
    expect(changeBody(PRESET, { ...formValues(PRESET), tags: {} }, undefined)).toEqual({});
  });
});

describe("deploy", () => {
  const cluster = (status, more) => ({
    id: "c1",
    slug: "preset-dev-main",
    status,
    repository: "preset:dev",
    branch: "main",
    environment: "ephemeral",
    ...more,
  });
  const values = deployValues(PRESET);

  it("starts from the preset", () => {
    expect(values).toMatchObject({ branch: "main", ttl: "8", provider: "", restore: false });
    expect(deployValues({ name: "x" })).toMatchObject({ branch: "main", ttl: "24" });
  });

  it("uses the active cluster of the name, branch and environment, and no other", () => {
    expect(deployTarget(PRESET, "main", [cluster("active")])).toMatchObject({ kind: "reuse" });
    expect(deployTarget(PRESET, "main", [cluster("provisioning")])).toMatchObject({ kind: "second" });
    for (const other of [{ repository: "preset:other" }, { branch: "dev" }, { environment: "staging" }]) {
      expect(deployTarget(PRESET, "main", [cluster("active", other)])).toEqual({ kind: "new" });
    }
    expect(deployTarget(PRESET, "main", [cluster("destroy-scheduled")])).toEqual({ kind: "new" });
  });

  it("says what each case does and costs", () => {
    expect(targetText({ kind: "reuse", cluster: cluster("active") }, "main")).toContain("replaces what runs there");
    expect(targetText({ kind: "second", cluster: cluster("provisioning") }, "main")).toContain("a second cluster");
    expect(targetText({ kind: "new" }, "main")).toContain("cost money");
    expect(targetText({ kind: "new" }, "main")).toContain("If an image cannot be found, nothing is created.");
    expect(unknownTargetText("No permission.")).toContain("cluster: No permission. If there is one");
  });

  it("checks the provider, the time and the snapshot", () => {
    expect(checkDeploy({ ...values, ttl: "0" }, { needsProvider: true })).toEqual({
      provider: expect.any(String),
      ttl: expect.any(String),
    });
    expect(checkDeploy({ ...values, ttl: "" }, { reuse: cluster("active") })).toEqual({});
    expect(checkDeploy({ ...values, restore: true }, {})).toEqual({ snapshot: "Choose a snapshot." });
    expect(checkDeploy({ ...values, restore: true }, { snapshot: {}, chosen: [] }).services).toBeTruthy();
    expect(checkDeploy({ ...values, restore: true, mode: "latest", maxAge: "0" }, {}).maxAge).toBeTruthy();
  });

  it("asks for a tick before a restore may overwrite, and only then", () => {
    const restoring = { ...values, restore: true, mode: "latest" };
    expect(checkDeploy(restoring, { mayOverwrite: true }).replace).toBeTruthy();
    expect(checkDeploy({ ...restoring, replace: true }, { mayOverwrite: true })).toEqual({});
    expect(checkDeploy(restoring, {})).toEqual({});
    expect(checkDeploy(values, { mayOverwrite: true })).toEqual({});
  });

  it("says that it may have started only when the server cannot say", () => {
    expect(deployFailure({ message: "No", status: 400 })).toBe("No");
    for (const status of [undefined, 500, 502]) {
      expect(deployFailure({ message: "Lost", status })).toContain("Lost. Seedpod may have started it.");
    }
  });

  it("sends the branch, provider and time, but not to a cluster that keeps its own", () => {
    const chosen = { ...values, branch: " ", provider: "tart" };
    expect(deployBody(PRESET, chosen, {})).toEqual({
      branch: "main",
      provider_override: "tart",
      ttl_hours: 8,
      data_initialization: null,
    });
    expect(deployBody(PRESET, chosen, { reuse: cluster("active") })).toMatchObject({ provider_override: null, ttl_hours: null });
  });

  it("asks for a snapshot, its databases unless all are chosen, or the latest one", () => {
    const snapshot = { services: [{ service_name: "a" }, { service_name: "b" }] };
    const restore = (more, chosen = ["a", "b"]) =>
      deployBody(PRESET, { ...values, restore: true, snapshot: "s1", ...more }, { snapshot, chosen }).data_initialization;
    expect(restore({})).toEqual({ restore_from_snapshot: "s1" });
    expect(restore({}, ["a"])).toEqual({ restore_from_snapshot: "s1", services: ["a"] });
    expect(restore({ mode: "latest", fromBranch: "", maxAge: "" })).toEqual({
      restore_from_latest: { branch: null, max_age_days: null },
    });
  });

  it("tells a made deployment, a rejected one, and nothing apart", () => {
    expect(deployOutcome({ status: "queued", deployment_id: "d" })).toEqual({ id: "d" });
    const rejected = { status: "manifest_resolution_failed", deployment_id: "d", cluster_id: "c" };
    expect(deployOutcome(rejected)).toEqual({ id: "d" });
    expect(deployOutcome({ ...rejected, cluster_id: null, message: "no image for web" }).failure).toMatch(/^Nothing was made\. .*no image for web/i);
  });

  it("says what deleting leaves", () => {
    expect(deleteText()).toBe("You cannot undo this. Its clusters and deployments stay, and a running cluster keeps running until its time ends.");
  });
});
