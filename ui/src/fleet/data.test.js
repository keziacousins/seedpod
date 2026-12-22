import { describe, expect, it } from "vitest";
import { NOW, clusters, instances, metrics } from "../gallery/sample.js";
import { clusterState, findRow, fleetRows, goneClusters, machineUsage, metricsNotes, urlId } from "./data.js";

const now = Date.parse(NOW);
const inMinutes = (minutes) => new Date(now + minutes * 60000).toISOString();
const loaded = { data: metrics, error: null, loading: false, lastOkAt: now, intervalSeconds: 15 };
const rowsWith = (change = {}) => fleetRows({ clusters, instances, metrics: loaded, now, ...change });
const cluster = (more) => ({ ...clusters[0], ...more });
const only = (record, more) => rowsWith({ clusters: [cluster(record)], instances: [], ...more })[0];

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
    expect(only({}, figures({ cpu_percent: 100, memory_percent: 89, pressure_percent: 24 })).attention).toBe(false);
    expect(only({}, figures({ memory_percent: 90 })).attention).toBe(true);
    expect(only({}, figures({ swap_percent: 90 })).attention).toBe(true);
    expect(only({}, figures({ pressure_percent: 25 })).attention).toBe(true);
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
