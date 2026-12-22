import { describe, expect, it } from "vitest";
import { listUrl, parseRoute, runUrl, stepUrl, timersUrl } from "./routes.js";

const list = { show: "failed", q: "ssh", sort: "took", dir: "desc" };
const QUERY = "?show=failed&q=ssh&sort=took&dir=desc";
const plain = { show: "all", q: "", sort: "", dir: "asc" };

describe("the URLs of the Workflows page", () => {
  it("read the list and the timers", () => {
    expect(parseRoute(listUrl(list))).toEqual({ list, timers: false, run: null, step: null });
    expect(parseRoute("/workflows/timers")).toEqual({ list: plain, timers: true, run: null, step: null });
    expect(timersUrl({})).toBe("/workflows/timers");
    expect(parseRoute("/fleet")).toBeNull();
  });

  it("read a run, its steps and a step, with the query of the list", () => {
    expect(parseRoute(`/workflows/abc${QUERY}`)).toEqual({ list, timers: false, run: { id: "abc", tab: "overview" }, step: null });
    expect(parseRoute(runUrl("abc", "steps", {})).run).toEqual({ id: "abc", tab: "steps" });
    const url = stepUrl("abc", "wave[1].ready", "input", list);
    expect(url).toBe(`/workflows/abc/steps/wave%5B1%5D.ready/input${QUERY}`);
    expect(parseRoute(url)).toMatchObject({ run: { id: "abc", tab: "steps" }, step: { path: "wave[1].ready", tab: "input" } });
    expect(parseRoute(stepUrl("abc", "wave[*].apply", "overview", {})).step.path).toBe("wave[*].apply");
    expect(parseRoute("/workflows/abc/steps/wave[1].ready").step.path).toBe("wave[1].ready");
  });

  it("send a wrong address to the nearest right one", () => {
    expect(parseRoute("/workflows/abc/nothing")).toEqual({ redirect: "/workflows/abc" });
    expect(parseRoute("/workflows/abc/overview")).toEqual({ redirect: "/workflows/abc" });
    expect(parseRoute("/workflows/abc/steps/spec/logs")).toEqual({ redirect: "/workflows/abc/steps/spec" });
    expect(parseRoute("/workflows/timers/x")).toEqual({ redirect: "/workflows/timers" });
  });
});
