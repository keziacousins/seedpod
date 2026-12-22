import { describe, expect, test } from "vitest";
import {
  actionsFor,
  auditRows,
  costText,
  countOf,
  currentDeployment,
  deploymentRows,
  destroyQuery,
  destroyText,
  eventRows,
  extendNote,
  rehabilitateText,
  destroyBlocked,
  podRows,
  restoreRows,
  usageDetails,
} from "./rows.js";
import { formatWhen } from "../../lib/format.js";

const NOW = Date.parse("2026-12-22T09:00:00+00:00");
const at = (minutes) => new Date(NOW + minutes * 60000).toISOString().replace("Z", "+00:00");
const cluster = (status, more) => ({ status, expires_at: at(60), environment: "ephemeral", ...more });
const allowed = (status, more) => Object.entries(actionsFor(cluster(status, more))).filter(([, yes]) => yes).map(([name]) => name);

describe("actionsFor", () => {
  test.each([
    ["new", []],
    ["provisioning", ["extend"]],
    ["active", ["snapshot", "extend", "destroy"]],
    ["destroy-scheduled", []],
    ["destroying", []],
    ["destroyed", ["rehabilitate"]],
    ["destroy-failed", ["destroy", "rehabilitate"]],
    ["failed", ["destroy", "rehabilitate"]],
    ["zombie", ["rehabilitate"]],
    ["unmanaged", []],
  ])("%s", (status, names) => expect(allowed(status)).toEqual(names));

  test("no extension without an end, or in production", () => {
    expect(allowed("active", { expires_at: null })).toEqual(["snapshot", "destroy"]);
    expect(allowed("active", { environment: "production" })).toEqual(["snapshot", "destroy"]);
  });
});

test("extending adds to the end, or to now once the end has passed", () => {
  expect(extendNote(at(42), 2, NOW)).toBe("Time left goes from 42m to 2h 42m.");
  expect(extendNote(at(-5), 1, NOW)).toBe("Time left goes from Expired to 1h 00m.");
  expect(extendNote(null, 1, NOW)).toBe("");
});

test("destroy: force for a discovered cluster only, and the snapshot when ticked", () => {
  expect(destroyQuery({ origin: "managed" }, false)).toBe("");
  expect(destroyQuery({ origin: "managed" }, true)).toBe("?snapshot_before_destroy=true");
  expect(destroyQuery({ origin: "discovered" }, true)).toBe("?force=true&snapshot_before_destroy=true");
  expect(destroyText({ origin: "managed", node_count: 3 })).toBe(
    "This deletes the cluster, its 3 nodes and all their data. You cannot undo it.",
  );
  expect(destroyText({ origin: "discovered", node_count: 1 })).toContain("Seedpod did not create this cluster");
});

test("a production cluster is not destroyed from here, and the text says how it can be", () => {
  const live = { origin: "managed", environment: "production", slug: "prod-main", node_count: 3 };
  expect(destroyBlocked(live)).toBe(true);
  expect(destroyText(live)).toContain("seedpodctl clusters destroy prod-main --force");
  expect(destroyBlocked({ ...live, environment: "ephemeral" })).toBe(false);
});

test("rehabilitating says when the cluster gets a new hour, and how to get more", () => {
  const text = (expires_at, more) => rehabilitateText(cluster("destroy-failed", { expires_at, ...more }), NOW);
  expect(text(at(-1))).toContain("Its time ran out, so it gets 1 hour from now. Extend it after that");
  expect(text(at(59))).toContain("It has less than an hour left, so it gets 1 hour from now.");
  expect(text(at(-1), { environment: "production" })).toMatch(/1 hour from now\. Seedpod then destroys it\.$/);
  for (const end of [at(60), null]) expect(text(end)).not.toContain("1 hour");
});

test("cost and usage words leave out what the API does not send", () => {
  expect(costText({ cost_per_hour: 0.071, total_cost: 0.4 })).toBe("$0.071/h, $0.40 so far");
  expect(costText({ cost_per_hour: null, total_cost: null })).toBe("");
  // The server stores 0 for every cluster: it means that the cost is not known.
  expect(costText({ cost_per_hour: 0, total_cost: 0 })).toBe("");
  expect(usageDetails(undefined)).toMatchObject({ cpu: "", memory: "", swap: "" });
  expect(usageDetails({ nodes_total: 3, nodes_reporting: 2, current: null }).cpu).toBe("2 of 3 nodes report");
  const gib = 1024 ** 3;
  const current = { memory_used_bytes: gib, memory_total_bytes: 4 * gib, swap_used_bytes: 0, swap_total_bytes: 0 };
  expect(usageDetails({ nodes_total: 1, nodes_reporting: 1, current })).toMatchObject({
    cpu: "Across 1 node",
    memory: "1.0 GiB of 4.0 GiB",
    swap: "",
  });
});

test("pods: short names, a warning for a running pod that is not ready, and no data", () => {
  const pod = (name, status, ready) => ({ name, namespace: "default", status, ready, restarts: 0, image: "ghcr.io/exampleco/api:1" });
  const rows = podRows(
    [pod("api-6d9f7c8b5-x2k4q", "Running", "2/2"), pod("db-0", "Running", "0/1"), pod("job-x2k4q", "Completed", "0/1")],
    { data: { clusters: [{ pods: [{ namespace: "default", name: "db-0", current: { cpu_millicores: 7 } }] }] } },
  );
  expect(rows.map(({ name, sub, tone }) => [name, sub, tone])).toEqual([
    ["api", "6d9f7c8b5-x2k4q", "ok"],
    ["db", "Replica 0", "warn"],
    ["job", "x2k4q", "ok"],
  ]);
  expect(rows[0].image).toBe("api:1");
  expect(rows[1].cpu.text).toBe("7.0m");
  expect(rows[1].memory.value).toBeNull();
  expect(podRows([pod("db-0", "Running", "1/1")], { loading: true })[0].cpu).toEqual({ pending: true });
});

test("the current deployment is the newest that nothing replaced, while it runs or is on its way", () => {
  const row = (deployment_id, status, superseded_by = null) => ({ deployment_id, status, superseded_by, deployed_at: at(-90) });
  const list = [row("c", "superseded", "a"), row("a", "active"), row("b", "failed")];
  expect(currentDeployment(list).deployment_id).toBe("a");
  expect(currentDeployment([row("b", "failed"), row("a", "active")])).toBeNull();
  expect(currentDeployment([])).toBeNull();
  const rows = deploymentRows(list, NOW);
  expect(rows.map(({ sub }) => sub)).toEqual(["", "Current", ""]);
  expect(rows[0].deployed).toBe("1h ago");
});

test("events: warnings, a link for pods, and a count above one", () => {
  const event = (kind, type, count) => ({
    namespace: "default",
    name: "x",
    type,
    reason: "BackOff",
    message: "m",
    count,
    involved_object_kind: kind,
    involved_object_name: "api-0",
    last_timestamp: at(-5),
  });
  const [first, second] = eventRows([event("Pod", "Warning", 3), event("Deployment", "Normal", 1)], NOW);
  expect(first).toMatchObject({ tone: "warn", count: 3, when: "5m ago", pod: { namespace: "default", name: "api-0" } });
  expect(second).toMatchObject({ tone: "none", count: "", pod: null });
  expect(first.id).not.toBe(second.id);
});

test("history: state changes and restores", () => {
  const [change] = auditRows([{ id: 2, from_state: "provisioning", to_state: "destroy-failed", actor: "engine", timestamp: at(0) }]);
  expect(change).toMatchObject({ name: "Destroy failed", from: "Provisioning", tone: "fail" });
  const [restore] = restoreRows([{ id: "1", status: "succeeded", services_total: 2, snapshot_id: null, started_at: null }]);
  expect(restore).toMatchObject({ name: "No snapshot named", services: "0/2", when: "", snapshot: "" });
});

test("a full list may have more, and a time reads as a date", () => {
  expect(countOf(undefined)).toBeUndefined();
  expect(countOf([1, 2], 2)).toBe("2+");
  expect(countOf([1], 2)).toBe(1);
  expect(formatWhen("2026-12-20T09:25:00+00:00")).toMatch(/^20 Dec 2026, \d\d:25$/);
  expect(formatWhen(null)).toBe("");
});
