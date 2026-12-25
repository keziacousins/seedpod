import { describe, expect, test } from "vitest";
import { clusterRequests, limitText, resourceLimits, resourceMarks, resourceText } from "./resources.js";

const MIB = 1024 * 1024;
const amounts = (cpu_millicores = null, memory_bytes = null) => ({ cpu_millicores, memory_bytes });
const item = (requests, limits) => ({ requests: amounts(...requests), limits: amounts(...limits) });
const full = item([500, 256 * MIB], [1500, 512 * MIB]);
const open = item([], []);

describe("what a pod or container asks for, in words", () => {
  test.each([
    [full, "cpu_millicores", "Requested 500m, limit 1.5 cores"],
    [full, "memory_bytes", "Requested 256 MiB, limit 512 MiB"],
    [item([1000], [2000]), "cpu_millicores", "Requested 1 core, limit 2 cores"],
    [item([100], []), "cpu_millicores", "Requested 100m, no limit"],
    [item([], [100]), "cpu_millicores", "No request, limit 100m"],
    [open, "memory_bytes", "No request, no limit"],
  ])("%#", (from, field, text) => expect(resourceText(from, field)).toBe(text));

  test("swap has none, and what the server could not read is not called unset", () => {
    expect(resourceText(full, "swap_bytes")).toBeUndefined();
    for (const unread of [undefined, {}, { ...full, requests: null }, { ...full, limits: null }]) {
      expect(resourceText(unread, "memory_bytes")).toBeUndefined();
    }
    expect(limitText({ ...full, limits: null }, "memory_bytes")).toBeUndefined();
  });

  test("the line under a figure in a table", () => {
    expect(limitText(full, "memory_bytes")).toBe("of 512 MiB");
    expect(limitText(full, "cpu_millicores")).toBe("of 1.5 cores");
    expect(limitText(open, "memory_bytes")).toBe("no limit");
  });
});

test("marks are only for what is set", () => {
  expect(resourceMarks(full, "cpu_millicores")).toEqual([
    { kind: "request", value: 500 },
    { kind: "limit", value: 1500 },
  ]);
  expect(resourceMarks(open, "cpu_millicores")).toEqual([]);
  expect(resourceMarks(undefined, "memory_bytes")).toEqual([]);
});

test("only memory gets a colour near its limit", () => {
  expect(resourceLimits(item([], [null, 1000]), "memory_bytes")).toEqual({ warn: 750, high: 900 });
  expect(resourceLimits(full, "cpu_millicores")).toBeNull();
  expect(resourceLimits(open, "memory_bytes")).toBeNull();
});

describe("what the pods of a cluster request together", () => {
  const pod = (requests, status = "Running") => ({ status, requests: amounts(...requests) });
  const entry = (pods) => ({ allocatable: amounts(4000, 8000 * MIB), pods });
  const sums = (found) => found.figures.map(({ requested, used, total }) => [requested, used, total]);

  test("running and waiting pods count, finished ones do not", () => {
    const pods = [pod([500, 100 * MIB]), pod([1000], "Pending"), pod([], "Running"), pod([900, MIB], "Succeeded"), pod([900], "Failed")];
    const found = clusterRequests(pods, entry([{ current: amounts(250, 50 * MIB) }]));
    expect(sums(found)).toEqual([
      [1500, 250, 4000],
      [100 * MIB, 50 * MIB, 8000 * MIB],
    ]);
    expect(found.open).toBe(1);
    expect(found.figures[0].text(1500, 4000)).toBe("1.5 of 4 cores");
  });

  test("no reading is not 0", () => {
    for (const pods of [undefined, [], [{ current: null }]]) {
      expect(clusterRequests([pod([500])], entry(pods)).figures[0].used).toBeNull();
    }
  });

  test("a running pod with no reading is counted, for each figure", () => {
    const named = (name, status) => ({ ...pod([500], status), namespace: "default", name });
    const reading = (name, current) => ({ namespace: "default", name, current });
    const pods = [named("a"), named("b"), named("c"), named("d"), named("e", "Pending")];
    const readings = [reading("a", amounts(900, MIB)), reading("b", null), reading("c", amounts(null, MIB))];
    const found = clusterRequests(pods, entry(readings));
    expect(found.unread).toBe(3); // b, c and d: a pod that waits for a node has none by nature
    expect(found.figures.map(({ used }) => used)).toEqual([900, 2 * MIB]);
    expect(clusterRequests(pods, entry([reading("c", amounts(null, MIB))])).figures[0].used).toBeNull();
  });

  test("a small amount of CPU is not 0", () => {
    const { text } = clusterRequests([pod([4])], entry([])).figures[0];
    expect([text(4, 4000), text(118, 4000)]).toEqual(["0.004 of 4 cores", "0.12 of 4 cores"]);
  });

  test("nothing until all of it is known", () => {
    expect(clusterRequests(undefined, entry([]))).toBeNull();
    expect(clusterRequests([pod([500])], undefined)).toBeNull();
    expect(clusterRequests([pod([500])], { allocatable: null, pods: [] })).toBeNull();
    expect(clusterRequests([pod([500]), { status: "Running", requests: null }], entry([]))).toBeNull();
    expect(clusterRequests([{ status: "Running" }], entry([]))).toBeNull(); // an older server
  });
});
