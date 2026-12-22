import { describe, expect, it } from "vitest";
import * as m from "./model.js";

const rule = (more) => ({
  ...{ name: "r", description: "", enabled: true, repo_patterns: ["exampleco-*"], branch_patterns: ["main", "dev"] },
  ...{ tag_pattern: null, action: "create_ephemeral", config: {} },
  ...more,
});
const DEFAULTS = { ephemeral: { ttl_hours: 8 }, persistent: {} };
const SERVER = { defaults: DEFAULTS, default_ttl_hours: 5 };
const FALLBACK = "branch_discovery_with_fallback";
const STRATEGIES = { [FALLBACK]: { supported: true }, strict_branch: { supported: false } };

describe("the list", () => {
  const rows = m.configRows({
    config: {
      global_ephemeral_enabled: true,
      defaults: DEFAULTS,
      rules: [rule({ config: { deployment_profile: "good" } }), rule({ name: "off", enabled: false, tag_pattern: "v*" })],
    },
    profiles: {
      good: { services: ["a"], resolution_strategy: null },
      strict: { services: [], resolution_strategy: "strict_branch" },
    },
    strategies: STRATEGIES,
    fallback: FALLBACK,
  });
  const by = (name) => rows.find((row) => row.name === name);

  it("has the rules first, in the order the server tries them", () => {
    expect(rows.map((row) => row.name)).toEqual(["r", "off", "good", "strict", FALLBACK, "strict_branch"]);
    expect(by("r")).toMatchObject({ sub: "Rule 1 of 2", state: "Enabled", tone: "ok", match: "exampleco-* · main, dev" });
    expect(by("off")).toMatchObject({ state: "Disabled", tone: "idle", match: "exampleco-* · main, dev · tag v*" });
  });

  it("marks what the engine refuses", () => {
    expect(by("strict_branch").state).toBe("Not supported");
    expect(by("strict")).toMatchObject({ state: "Cannot deploy", tone: "fail", sub: "0 services" });
    expect(by("good")).toMatchObject({ tone: "none", sub: "1 service" });
    expect(by(FALLBACK).sub).toBe("Default strategy");
    expect(m.refusedStrategy("gone", STRATEGIES, FALLBACK)).toBe("gone");
    expect(m.refusedStrategy("gone", undefined, FALLBACK)).toBeNull();
  });

  it("says the facts of the whole configuration", () => {
    const config = { version: "1.0", defaults: DEFAULTS, global_ephemeral_enabled: true, rules: [rule(), rule({ enabled: false })] };
    expect(m.summaryNotes(config, FALLBACK)).toEqual([
      "Rules version 1.0: 1 enabled, 1 disabled.",
      "Ephemeral clusters are on. One lives 8h when its rule sets no time.",
      `Default strategy: ${FALLBACK}.`,
    ]);
    expect(m.summaryNotes({ ...config, global_ephemeral_enabled: false }, "")[1]).toContain("Ephemeral clusters are off. An update that matches");
  });
});

describe("a rule", () => {
  it("takes the defaults of its action under its own config, as the server does", () => {
    expect(m.ruleEffect(rule(), SERVER)).toMatchObject({ environment: "ephemeral", ttl: "8h", profile: "ephemeral-stack" });
    expect(m.ruleEffect(rule({ config: { ttl_hours: 1, deployment_profile: "p" } }), SERVER)).toMatchObject({ ttl: "1h", named: "p" });
    expect(m.ruleEffect(rule(), { default_ttl_hours: 5 }).ttl).toBe("5h");
    expect(m.ruleEffect(rule({ config: { ttl_hours: 0 } }), SERVER).ttl).toBe("No limit");
    expect(m.ruleEffect(rule({ action: "update_environment", config: { environment: "dev" } }), SERVER).environment).toBe("dev");
    expect(m.ruleEffect(rule({ action: "staging_then_manual" }), SERVER).text).toContain("no approval follows");
    expect(m.ruleEffect(rule({ action: "no_action" }), SERVER).profile).toBeNull();
  });

  it("names the keys that nothing reads", () => {
    expect(m.unreadKeys(rule({ action: "staging_then_manual", config: { owner: "x" } }))).toEqual(["owner"]);
    expect(m.unreadKeys(rule({ config: { ttl_hours: 1 } }))).toEqual([]);
    expect(m.unreadKeys(rule({ action: "no_action", config: { ttl_hours: 1 } }))).toEqual(["ttl_hours"]);
  });

  it("says how a tag is matched", () => {
    expect(m.matchSentences(rule({ tag_pattern: "v*" }))[2]).toContain("matched on the tag only");
    expect(m.matchSentences(rule())[2]).toContain("looks at the branch");
  });

  it("is written with the names of the file", () => {
    const text = m.ruleYaml(rule());
    expect(text).toContain("It is not the file");
    expect(text).toContain("branch_pattern:\n  - main\n  - dev\n");
    expect(text).not.toContain("tag_pattern");
  });

  it("says what a toggle and a reload undo", () => {
    expect(m.toggleText(rule())).toContain("skips this rule");
    expect(m.toggleText(rule({ enabled: false }))).toContain("uses this rule again");
    expect(m.reloadedText({ total: 1, enabled: 1 })).toBe("Reloaded the rules: 1 rule, 1 enabled.");
  });

  it("says that a lost answer may have been done", () => {
    expect(m.mayBeDone(Object.assign(new Error("No"), { status: 403 })).message).toBe("No");
    expect(m.mayBeDone(Object.assign(new Error("Bad"), { status: 500 })).message).toContain("may have been done");
    expect(m.mayBeDone(new Error("Failed to fetch")).message).toContain("may have been done");
  });
});

describe("a rule that can never deploy", () => {
  const profiles = { good: {}, strict: { resolution_strategy: "strict_branch" }, blank: { resolution_strategy: "" } };
  const config = { global_ephemeral_enabled: true, defaults: DEFAULTS };
  const state = (deployment_profile, more, known = { profiles, strategies: STRATEGIES, fallback: FALLBACK }) =>
    m.ruleState(rule({ config: deployment_profile ? { deployment_profile } : {}, ...more }), { ...config }, known).state;

  it("says so, unless it is disabled or the profiles are not known", () => {
    expect(state("good")).toBe("Enabled");
    for (const name of ["gone", "strict", "blank", ""]) expect(state(name)).toBe("Cannot deploy"); // "" is the fallback profile
    expect(state("gone", { enabled: false })).toBe("Disabled");
    expect(state("gone", {}, {})).toBe("Enabled");
    expect(state("strict", {}, { profiles })).toBe("Enabled");
    expect(state("gone", { action: "no_action" })).toBe("Enabled");
    const off = { ...config, global_ephemeral_enabled: false };
    expect(m.ruleState(rule(), off, { profiles }).state).toBe("Cannot deploy");
    expect(m.ruleEffect(rule(), SERVER, true)).toEqual({ text: "Nothing is deployed while ephemeral clusters are off.", profile: null });
  });

  it("says that the file is broken, and not that it is absent", () => {
    const known = { profiles, broken: { damaged: "why" }, strategies: STRATEGIES, fallback: FALLBACK };
    const damaged = rule({ config: { deployment_profile: "damaged" } });
    expect(m.ruleBlock(damaged, config, known)).toEqual({ broken: "why", profile: "damaged" });
    const rows = m.configRows({ config: { ...config, rules: [damaged] }, ...known });
    expect(rows.find((row) => row.id === "profiles:damaged")).toMatchObject({ state: "Cannot deploy", sub: "The file is broken" });
    expect(rows[0].state).toBe("Cannot deploy");
  });

  it("refuses an empty strategy, also while the default is not known", () => {
    expect(m.refusedStrategy("", STRATEGIES, "")).toBe("");
    expect(m.refusedStrategy(null, STRATEGIES, "")).toBeNull();
    expect(m.strategyName("")).toBe('"" (empty)');
  });
});

describe("the name of a rule", () => {
  it("is compared as text", () => {
    expect(m.positionOf([rule(), rule({ name: 2024 })], "2024")).toBe(2);
  });

  it("cannot always be sent to the server", () => {
    expect(m.unreachable(rule({ name: 2024 }))).toContain("not text");
    for (const name of ["a/b", ".", ".."]) expect(m.unreachable(rule({ name }))).toContain("from here");
    expect(m.unreachable(rule({ name: "v1.2" }))).toBe("");
  });
});

describe("a profile", () => {
  const profile = {
    cluster_spec: { node_specification: { cpu_cores: 2, memory_gb: 4 }, cluster_config: { node_count: 3 } },
    services: {
      api: { port: 8000, replicas: 1 },
      jobs: { port: 0, replicas: 0, deploy_wave: 2, branch_override: "stable" },
      db: { external: true, image_override: "postgres:16" },
      cache: null,
    },
  };

  it("has the services as the file has them, with the server's defaults", () => {
    expect(m.serviceRows(profile)).toEqual([
      { id: "api", name: "api", sub: "api", image: "Built from the branch, else a fallback branch", port: 8000, replicas: 1, wave: 3 },
      { id: "jobs", name: "jobs", sub: "jobs", image: "Built from stable, else a fallback branch", port: "", replicas: 0, wave: 2 },
      { id: "db", name: "db", sub: "db", image: "postgres:16", port: "", replicas: "", wave: 3 },
      { id: "cache", name: "cache", sub: "cache", image: "Built from the branch, else a fallback branch", port: "", replicas: "", wave: 3 },
    ]);
  });

  it("reads only what the server reads", () => {
    const [row] = m.serviceRows({ services: { a: { image: "x:1", external: true, branch_override: "b", deploy_wave: null } } });
    expect(row).toMatchObject({ image: "", wave: "null (refused)" });
  });

  it("has the cluster and the fallback branches", () => {
    const facts = Object.fromEntries(m.clusterFacts(profile).map(({ label, value }) => [label, value]));
    expect(facts).toMatchObject({ Provider: "digitalocean (the server's default)", Nodes: 3, "CPU cores": 2, Memory: "4 GB", Disk: null });
    expect(m.profileFacts({}, { label: "s" })[3].value).toBe("dev, main");
    expect(m.profileFacts({ fallback_branches: ["staging"] }, { label: "s" })[3].value).toBe("staging");
  });
});
