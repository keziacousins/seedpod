/**
 * The metrics helpers (DR-0063). Pure functions, no DOM.
 *
 * The two rules these pin: "no data" is never a number (zero is a real answer, and null is not zero), and a
 * line has gaps (a missing value, or a stretch with no points, breaks it).
 */

import { describe, expect, it } from "vitest";

import {
  overviewRows,
  NO_DATA,
  NO_SWAP,
  buildLinePath,
  countValues,
  formatBytes,
  formatLoad,
  formatMillicores,
  formatPercent,
  formatUsedOfTotal,
  hasFigures,
  isStale,
  maxOf,
  metricsUrl,
  nowSeconds,
  num,
  pollSeconds,
  swapText,
  toneFor,
} from "./metrics";

describe("num", () => {
  it("accepts finite numbers, zero included", () => {
    expect(num(0)).toBe(0);
    expect(num(-1.5)).toBe(-1.5);
  });

  it.each([null, undefined, NaN, Infinity, -Infinity, "5", true, [], {}])("refuses %s", (value) => {
    expect(num(value)).toBeNull();
  });
});

describe("formatPercent", () => {
  it("shows zero as zero and null as no data", () => {
    expect(formatPercent(0)).toBe("0.0%");
    expect(formatPercent(null)).toBe(NO_DATA);
    expect(formatPercent(undefined)).toBe(NO_DATA);
    expect(formatPercent(NaN)).toBe(NO_DATA);
    expect(formatPercent("12")).toBe(NO_DATA);
  });

  it("uses one decimal below 10 and none above", () => {
    expect(formatPercent(4.56)).toBe("4.6%");
    expect(formatPercent(9.99)).toBe("10.0%");
    expect(formatPercent(10)).toBe("10%");
    expect(formatPercent(49.6)).toBe("50%");
    expect(formatPercent(100)).toBe("100%");
  });

  it("clamps what is out of range", () => {
    expect(formatPercent(250)).toBe("100%");
    expect(formatPercent(-3)).toBe("0.0%");
  });
});

describe("formatBytes", () => {
  it("formats each unit", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1.0 KiB");
    expect(formatBytes(1536)).toBe("1.5 KiB");
    expect(formatBytes(100 * 1024 ** 2)).toBe("100 MiB");
    expect(formatBytes(2 * 1024 ** 3)).toBe("2.0 GiB");
    expect(formatBytes(3.25 * 1024 ** 4)).toBe("3.3 TiB");
  });

  it("stops at the largest unit", () => {
    expect(formatBytes(2048 * 1024 ** 5)).toBe("2048 PiB");
  });

  it("is no data for what is not a size", () => {
    for (const v of [null, undefined, NaN, -1, "10", Infinity]) expect(formatBytes(v)).toBe(NO_DATA);
  });
});

describe("formatUsedOfTotal", () => {
  it("needs both", () => {
    expect(formatUsedOfTotal(1024 ** 3, 2 * 1024 ** 3)).toBe("1.0 GiB of 2.0 GiB");
    expect(formatUsedOfTotal(0, 1024)).toBe("0 B of 1.0 KiB");
    expect(formatUsedOfTotal(null, 1024)).toBe(NO_DATA);
    expect(formatUsedOfTotal(1024, undefined)).toBe(NO_DATA);
  });
});

describe("formatMillicores", () => {
  it("formats millicores and cores", () => {
    expect(formatMillicores(0)).toBe("0m");
    expect(formatMillicores(2.5)).toBe("2.5m");
    expect(formatMillicores(250)).toBe("250m");
    expect(formatMillicores(999.6)).toBe("1000m");
    expect(formatMillicores(1000)).toBe("1.00 cores");
    expect(formatMillicores(2500)).toBe("2.50 cores");
  });

  it("is no data for null and a negative", () => {
    expect(formatMillicores(null)).toBe(NO_DATA);
    expect(formatMillicores(-1)).toBe(NO_DATA);
  });
});

describe("formatLoad", () => {
  it("shows two decimals", () => {
    expect(formatLoad(0.5)).toBe("0.50");
    expect(formatLoad(0)).toBe("0.00");
    expect(formatLoad(null)).toBe(NO_DATA);
  });
});

describe("swapText", () => {
  it("tells a machine with no swap from one with no data", () => {
    expect(swapText({ swap_total_bytes: 0, swap_percent: null })).toBe(NO_SWAP);
    expect(swapText({ swap_total_bytes: null, swap_percent: null })).toBe(NO_DATA);
    expect(swapText(null)).toBe(NO_DATA);
    expect(swapText({ swap_total_bytes: 1000, swap_percent: 12.5 })).toBe("13%");
    expect(swapText({ swap_total_bytes: 1000, swap_percent: 0 })).toBe("0.0%");
  });
});

describe("hasFigures", () => {
  it("is false for null and for an object with only nulls", () => {
    expect(hasFigures(null)).toBe(false);
    expect(hasFigures(undefined)).toBe(false);
    expect(hasFigures({ cpu_percent: null, memory_percent: null })).toBe(false);
    expect(hasFigures("x")).toBe(false);
  });

  it("is true for any number, zero included", () => {
    expect(hasFigures({ cpu_percent: 0, memory_percent: null })).toBe(true);
  });
});

describe("toneFor", () => {
  it("has a tone for no data", () => {
    expect(toneFor(null)).toBe("none");
  });

  it("uses the limits, which belong to the high tone", () => {
    expect(toneFor(0)).toBe("ok");
    expect(toneFor(74.9)).toBe("ok");
    expect(toneFor(75)).toBe("warn");
    expect(toneFor(89.9)).toBe("warn");
    expect(toneFor(90)).toBe("high");
    expect(toneFor(10, { warn: 10, high: 25 })).toBe("warn");
    expect(toneFor(25, { warn: 10, high: 25 })).toBe("high");
  });
});

describe("isStale and pollSeconds", () => {
  it("is stale after two and a half intervals", () => {
    expect(isStale(0, 37_000, 15)).toBe(false);
    expect(isStale(0, 37_501, 15)).toBe(true);
    expect(isStale(null, 1e9, 15)).toBe(false); // never had an answer: nothing is old
  });

  it("takes the rhythm from the response, or 15 seconds", () => {
    expect(pollSeconds({ interval_seconds: 30 })).toBe(30);
    expect(pollSeconds({ interval_seconds: 0 })).toBe(15);
    expect(pollSeconds({ interval_seconds: "x" })).toBe(15);
    expect(pollSeconds(null)).toBe(15);
    expect(pollSeconds({})).toBe(15);
  });
});

describe("metricsUrl", () => {
  it("is the plain endpoint with no argument", () => {
    expect(metricsUrl()).toBe("/api/metrics");
    expect(metricsUrl({})).toBe("/api/metrics");
  });

  it("asks for one instance or one cluster, escaped", () => {
    expect(metricsUrl({ instance: "box-1" })).toBe("/api/metrics?instance=box-1");
    expect(metricsUrl({ instance: "a b&c=d" })).toBe("/api/metrics?instance=a%20b%26c%3Dd");
    expect(metricsUrl({ cluster: "exampleco-demo" })).toBe("/api/metrics?cluster=exampleco-demo");
  });

  it("narrows a cluster to one pod, and a pod needs its namespace", () => {
    expect(metricsUrl({ cluster: "c1", namespace: "mapco", pod: "web-1" })).toBe(
      "/api/metrics?cluster=c1&namespace=mapco&pod=web-1",
    );
    expect(metricsUrl({ cluster: "c1", pod: "web-1" })).toBe("/api/metrics?cluster=c1");
  });

  it("never sends both an instance and a cluster", () => {
    expect(metricsUrl({ instance: "i", cluster: "c" })).toBe("/api/metrics?instance=i");
  });
});

describe("nowSeconds", () => {
  it("reads the server's time", () => {
    expect(nowSeconds({ now: "2026-12-21T12:00:00+00:00" })).toBe(Date.parse("2026-12-21T12:00:00Z") / 1000);
  });

  it("falls back to the browser's clock", () => {
    expect(nowSeconds({}, 5000)).toBe(5);
    expect(nowSeconds({ now: "nonsense" }, 5000)).toBe(5);
    expect(nowSeconds(null, 5000)).toBe(5);
  });
});

describe("maxOf and countValues", () => {
  it("ignore what is not a number", () => {
    expect(maxOf([null, 3, NaN, 7, "9"])).toBe(7);
    expect(maxOf([])).toBeNull();
    expect(maxOf(null)).toBeNull();
    expect(maxOf([null])).toBeNull();
    expect(countValues({ cpu: [1, null, 0, NaN] }, "cpu")).toBe(2);
    expect(countValues({}, "cpu")).toBe(0);
  });
});

describe("buildLinePath", () => {
  const NOW = 10_000;
  const base = { now: NOW, windowSeconds: 3600, intervalSeconds: 15, width: 360, height: 100 };
  const at = (secondsAgo) => NOW - secondsAgo;

  it("draws nothing for no series, an empty one, or one with no values", () => {
    expect(buildLinePath(null, "cpu", base).d).toBe("");
    expect(buildLinePath({}, "cpu", base).d).toBe("");
    expect(buildLinePath({ t: [], cpu: [] }, "cpu", base)).toEqual({ d: "", segments: 0, points: 0 });
    expect(buildLinePath({ t: [at(30), at(15)], cpu: [null, null] }, "cpu", base)).toEqual({ d: "", segments: 0, points: 0 });
    expect(buildLinePath({ t: [at(15)], cpu: [1] }, "cpu", { ...base, now: undefined }).d).toBe("");
    expect(buildLinePath({ t: [at(15)], cpu: [1] }, "cpu", { ...base, windowSeconds: 0 }).d).toBe("");
  });

  it("draws one point as a dot", () => {
    const r = buildLinePath({ t: [at(0)], cpu: [50] }, "cpu", base);
    expect(r).toEqual({ d: "M360 50h0", segments: 1, points: 1 });
  });

  it("puts time on the x axis, the window ending at now, and 0 to 100 on the y axis, up", () => {
    const r = buildLinePath({ t: [at(3600), at(1800), at(0)], cpu: [0, 50, 100] }, "cpu", { ...base, intervalSeconds: 3600 });
    expect(r.d).toBe("M0 100L180 50L360 0");
    expect(r).toMatchObject({ segments: 1, points: 3 });
  });

  it("breaks the line at a value that is null", () => {
    const r = buildLinePath({ t: [at(60), at(45), at(30), at(15)], cpu: [10, null, 20, 30] }, "cpu", base);
    expect(r.segments).toBe(2);
    expect(r.points).toBe(3);
    expect(r.d.match(/M/g)).toHaveLength(2);
    expect(r.d.startsWith("M")).toBe(true);
  });

  it("breaks the line where the points are further apart than 2.5 intervals", () => {
    const joined = buildLinePath({ t: [at(60), at(22.5)], cpu: [10, 20] }, "cpu", base); // 37.5 s: not over
    const split = buildLinePath({ t: [at(60), at(22)], cpu: [10, 20] }, "cpu", base); // 38 s: over
    expect(joined.segments).toBe(1);
    expect(split.segments).toBe(2);
    expect(split.d).toMatch(/h0M.*h0$/);
  });

  it("takes the rhythm into account", () => {
    const series = { t: [at(100), at(40)], cpu: [10, 20] };
    expect(buildLinePath(series, "cpu", { ...base, intervalSeconds: 15 }).segments).toBe(2);
    expect(buildLinePath(series, "cpu", { ...base, intervalSeconds: 30 }).segments).toBe(1);
  });

  it("clamps a percentage that is out of range, and does not hide the point", () => {
    const r = buildLinePath({ t: [at(30), at(15)], cpu: [-20, 400] }, "cpu", base);
    expect(r.d).toBe("M357 100L358.5 0");
    expect(r.points).toBe(2);
  });

  it("leaves out points outside the window and times that are not numbers", () => {
    const r = buildLinePath(
      { t: [at(7200), "x", null, at(30), at(15), NOW + 100000], cpu: [90, 90, 90, 10, 20, 90] },
      "cpu",
      base,
    );
    expect(r.points).toBe(2);
    expect(r.segments).toBe(1);
  });

  it("breaks the line where time goes backwards", () => {
    const r = buildLinePath({ t: [at(15), at(30)], cpu: [10, 20] }, "cpu", base);
    expect(r.segments).toBe(2);
  });

  it("uses the shorter column when the two differ", () => {
    const r = buildLinePath({ t: [at(30), at(15), at(0)], cpu: [10, 20] }, "cpu", base);
    expect(r.points).toBe(2);
  });

  it("scales an open-ended column to its largest value", () => {
    const r = buildLinePath({ t: [at(15), at(0)], mem: [50, 100] }, "mem", { ...base, max: "auto" });
    expect(r.d).toBe("M358.5 50L360 0");
  });

  it("draws a column of all zeros along the bottom when auto-scaled", () => {
    const r = buildLinePath({ t: [at(15), at(0)], mem: [0, 0] }, "mem", { ...base, max: "auto" });
    expect(r.d).toMatch(/ 100L[\d.]+ 100$/);
  });

  it("refuses an axis with no span", () => {
    expect(buildLinePath({ t: [at(0)], cpu: [1] }, "cpu", { ...base, min: 5, max: 5 }).d).toBe("");
  });

  it("is a different column when asked for one", () => {
    const series = { t: [at(15), at(0)], cpu: [10, 10], mem: [null, 80] };
    expect(buildLinePath(series, "cpu", base).points).toBe(2);
    expect(buildLinePath(series, "mem", base).points).toBe(1);
    expect(buildLinePath(series, "nope", base).d).toBe("");
  });
});

describe("overviewRows", () => {
  it("lists instances first, then clusters, each with a kind, a name, a link and a unique key", () => {
    const response = {
      instances: [{ id: "same", slug: "crew-a-1", status: "active" }],
      clusters: [{ id: "same", name: "proof-x", status: "active", nodes_total: 1 }],
    };
    expect(overviewRows(response).map((r) => [r.kind, r.name, r.href, r.key])).toEqual([
      ["Instance", "crew-a-1", "/instances/same", "instance:same"],
      ["Cluster", "proof-x", "/clusters/same", "cluster:same"],
    ]);
  });

  it("keeps each row's own fields, so the figure cells still find current and series", () => {
    const row = overviewRows({ instances: [{ id: "i", slug: "s", current: { cpu_percent: 5 }, series: [] }], clusters: [] })[0];
    expect(row.current).toEqual({ cpu_percent: 5 });
    expect(row.series).toEqual([]);
  });

  it("escapes ids in links, and gives nothing for no answer or empty lists", () => {
    expect(overviewRows({ instances: [{ id: "a/b?c", slug: "x" }], clusters: [] })[0].href).toBe("/instances/a%2Fb%3Fc");
    expect(overviewRows(null)).toEqual([]);
    expect(overviewRows({})).toEqual([]);
  });
});
