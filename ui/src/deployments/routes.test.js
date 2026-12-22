import { describe, expect, it } from "vitest";
import { createLinks, parseRoute } from "./routes.js";

const list = { show: "current", q: "", sort: "", dir: "asc" };

describe("L8: the URLs of the Deployments page", () => {
  it("reads the list, the panel and its tabs", () => {
    expect(parseRoute("/deployments")).toEqual({ list, deployment: null });
    expect(parseRoute("/deployments/4c1e9a77").deployment).toEqual({ id: "4c1e9a77", tab: "overview" });
    expect(parseRoute("/deployments/4c1e9a77/history?show=failed&q=web&sort=name&dir=desc")).toEqual({
      list: { show: "failed", q: "web", sort: "name", dir: "desc" },
      deployment: { id: "4c1e9a77", tab: "history" },
    });
  });

  it("keeps the query of the list in its links", () => {
    const links = createLinks({ ...list, show: "all", q: "a b" });
    expect(links.list()).toBe("/deployments?show=all&q=a+b");
    expect(links.deployment("1", "history")).toBe("/deployments/1/history?show=all&q=a+b");
    expect(links.deployment("1", "overview")).toBe("/deployments/1?show=all&q=a+b");
  });

  it.each(["/deployments/1/overview", "/deployments/1/nothing", "/deployments/1/history/x"])("%s goes to the overview", (url) => {
    expect(parseRoute(url)).toEqual({ redirect: "/deployments/1" });
  });

  it("leaves other pages alone", () => expect([parseRoute("/fleet"), parseRoute("/deploymentsx")]).toEqual([null, null]));
});
