import { describe, expect, it } from "vitest";
import { NOW, clusters, instances, metrics } from "../gallery/sample.js";
import {
  clusterState, findRow, fleetRows, formatAgo, formatLeft, goneClusters, listProblems, machineUsage, metricsNotes, timeLeft, urlId,
} from "./data.js";

const now = Date.parse(NOW);
const inMinutes = (minutes) => new Date(now + minutes * 60000).toISOString();
const loaded = { data: metrics, error: null, loading: false, lastOkAt: now, intervalSeconds: 15 };
const rowsWith = (change = {}) => fleetRows({ clusters, instances, metrics: loaded, now, ...change });
const cluster = (more) => ({ ...clusters[0], ...more });
const only = (record, more) => rowsWith({ clusters: [cluster(record)], instances: [], ...more })[0];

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

describe("rows", () => {
  it("are named by the slug and say what they are", () => {
    expect(rowsWith().map(({ name, sub }) => `${name}: ${sub}`).slice(0, 6)).toEqual([
      "dev-stack: Cluster, 3 nodes",
      "staging: Cluster, 3 nodes",
      "web-preview: Cluster, 1 node",
      "orders-preview: Cluster, 1 node",
      "pr-209: Cluster, 1 node",
      "build-1: Instance, 8 GB",
    ]);
  });

  it("join the figures by id, and S5: say no data for one that has none", () => {
    const [first, , , provisioning] = rowsWith();
    expect(first.cpu).toMatchObject({ value: 35, text: "35%", field: "cpu_percent", response: metrics });
    expect(provisioning.cpu.value).toBeNull();
    expect(only({}, { metrics: { ...loaded, data: null, error: "no" } }).cpu.value).toBeNull();
    expect(only({}, { metrics: { ...loaded, data: null, loading: true } }).cpu).toEqual({ pending: true });
  });

  it("a machine without swap says so", () => {
    expect(machineUsage({ current: { swap_total_bytes: 0, swap_percent: null } }).swap).toMatchObject({ value: 0, text: "no swap" });
  });

  it("say when only some of the nodes report", () => {
    const entry = { ...metrics.clusters[0], nodes_total: 3, nodes_reporting: 2 };
    expect(only({}, { metrics: { ...loaded, data: { clusters: [entry] } } }).sub).toBe("Cluster, 3 nodes, 2 reporting");
  });

  it("a destroyed instance has no time left", () => {
    const [row] = rowsWith({ clusters: [], instances: [{ ...instances[0], status: "destroyed" }] });
    expect(row).toMatchObject({ gone: true, left: "", hard: "", attention: false });
  });
});

describe("a stale state", () => {
  it.each([["reconciliation_stale", "State not confirmed"], ["health_stale", "Health not confirmed"]])("%s", (field, text) => {
    const row = only({ [field]: true });
    expect(row).toMatchObject({ state: "Active", tone: "warn", attention: true });
    expect(row.stateNote.text).toBe(text);
  });

  it("does not hide a failure, and says nothing about a cluster that is gone", () => {
    expect(clusterState(cluster({ status: "failed", health_stale: true })).tone).toBe("fail");
    expect(clusterState(cluster({ status: "destroyed", health_stale: true }))).toMatchObject({ tone: "idle", stateNote: null });
  });
});

describe("needs attention", () => {
  const figures = (current) => ({ metrics: { ...loaded, data: { clusters: [{ id: clusters[0].id, current }] } } });
  it("is a warning, a failure or a figure past its limit", () => {
    expect(rowsWith().filter((row) => row.attention).map(({ name }) => name)).toContain("web-preview");
    expect(rowsWith().filter((row) => row.attention).map(({ name }) => name)).toContain("scratch");
    expect(only({}, figures({ cpu_percent: 74, pressure_percent: 9 })).attention).toBe(false);
    expect(only({}, figures({ memory_percent: 75 })).attention).toBe(true);
    expect(only({}, figures({ pressure_percent: 10 })).attention).toBe(true);
  });

  it("is never something that is gone", () => {
    expect(only({ status: "zombie" }).attention).toBe(false);
  });
});

describe("finding a row from the URL", () => {
  const live = { ...clusters[0], id: "new", slug: "web" };
  const old = { ...clusters[0], id: "old", slug: "web", status: "destroyed" };
  const rows = rowsWith({ clusters: [old, live], instances: [{ ...instances[0], slug: "web" }] });
  it("takes an id or a slug, and prefers the one that is not gone", () => {
    expect(findRow(rows, "cluster", "web").id).toBe("new");
    expect(findRow(rows, "cluster", "old").id).toBe("old");
    expect(findRow(rows, "instance", "web").kind).toBe("instance");
    expect(findRow(rows, "cluster", "x")).toBeUndefined();
  });
  it("links to a gone cluster by its id, because its slug may be another's by now", () => {
    expect(rows.map(urlId)).toEqual(["old", "web", "web"]);
  });
  it("links by id when a failed cluster and a live one share a slug", () => {
    const two = [rows[1].record, { ...rows[1].record, id: "failed-one", status: "failed" }];
    expect(fleetRows({ clusters: two, metrics: {}, now: NOW }).map(urlId)).toEqual(["new", "failed-one"]);
  });
  it("adds only the clusters that are gone to the list", () => {
    expect(goneClusters([old, live, { id: "x", status: "active" }], [live]).map(({ id }) => id)).toEqual(["old"]);
  });
});

describe("what is said about missing figures", () => {
  it.each([
    ["nothing when all is well", {}, []],
    ["a refusal", { data: null, error: "Insufficient permissions" }, ["No usage figures: Insufficient permissions."]],
    ["old figures", { lastOkAt: now - 5 * 60000 }, ["The usage figures are 5m old."]],
    ["a failed refresh", { error: "HTTP 500" }, ["The usage figures are less than a minute old: HTTP 500."]],
  ])("%s", (_, change, notes) => {
    expect(metricsNotes({ ...loaded, ...change }, now)).toEqual(notes);
  });
  it("the collector is off", () => {
    expect(metricsNotes({ ...loaded, data: { collecting: false } }, now)[0]).toMatch(/^No usage figures are being collected/);
  });
});

describe("E4: failures of the lists", () => {
  const ok = { data: {}, error: null, asOf: 5 };
  const failed = (status, message, asOf) => ({ data: asOf ? {} : null, asOf, error: Object.assign(new Error(message), { status }) });
  const problems = (clusters, instances) => listProblems([{ label: "clusters", resource: clusters }, { label: "instances", resource: instances }]);

  it("none", () => expect(problems(ok, ok)).toEqual({ error: null, notes: [] }));
  it("one part, with the age of its rows", () => {
    expect(problems(failed(500, "HTTP 500", 7), ok).error).toEqual({ message: "Could not load the clusters: HTTP 500.", asOf: 7 });
  });
  it("both in the same way are one sentence", () => {
    expect(problems(failed(500, "x"), failed(500, "x")).error.message).toBe("Could not load the clusters and instances: x.");
  });
  it("a key that may see one kind only gets a note", () => {
    expect(problems(ok, failed(403, "No permission"))).toEqual({ error: null, notes: ["The instances are not shown: No permission."] });
  });
  it("a key that may see nothing gets an error", () => {
    expect(problems(failed(403, "No"), failed(403, "No")).error.message).toBe("Could not load the clusters and instances: No.");
  });
});
