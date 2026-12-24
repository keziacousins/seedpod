import { describe, expect, it } from "vitest";
import { clusterUrl, createLinks, fleetUrl, instanceUrl, parseRoute, podUrl, urlOf } from "./routes.js";

const LIST = { show: "all", q: "", sort: "", dir: "asc" };
const logs = { container: "", previous: false, tail: 0, follow: true };
const shown = (part) => ({ list: LIST, cluster: null, pod: null, instance: null, ...part });
const pod = (tab, more) => ({ cluster: { id: "c1", tab: "pods" }, pod: { namespace: "default", name: "api-0", tab, logs, ...more } });

describe("L8: every URL is read and written back the same", () => {
  it.each([
    ["/fleet", {}],
    ["/fleet?show=attention&q=web+shop&sort=cpu&dir=desc", { list: { show: "attention", q: "web shop", sort: "cpu", dir: "desc" } }],
    ["/fleet?show=destroyed", { list: { ...LIST, show: "destroyed" } }],
    ["/fleet?q=100%25+%26+more", { list: { ...LIST, q: "100% & more" } }],
    ["/clusters/c1", { cluster: { id: "c1", tab: "overview" } }],
    ["/clusters/a%2Fb%3F", { cluster: { id: "a/b?", tab: "overview" } }],
    ...["pods", "deployments", "events", "history"].map((tab) => [`/clusters/c1/${tab}`, { cluster: { id: "c1", tab } }]),
    ["/clusters/c1/pods/default/api-0", pod("overview")],
    ...["logs", "environment", "events"].map((tab) => [`/clusters/c1/pods/default/api-0/${tab}`, pod(tab)]),
    ["/clusters/c1/pods/default/api-0/logs?container=api&previous=1&tail=500", pod("logs", { logs: { container: "api", previous: true, tail: 500, follow: true } })],
    ["/clusters/c1/events?show=clusters&q=dev", { list: { ...LIST, show: "clusters", q: "dev" }, cluster: { id: "c1", tab: "events" } }],
    ["/clusters/c1/pods/default/api-0/logs?q=dev&tail=50", { ...pod("logs", { logs: { ...logs, tail: 50 } }), list: { ...LIST, q: "dev" } }],
    ["/instances/i1", { instance: { id: "i1", tab: "overview" } }],
    ["/instances/i1/history?sort=name", { list: { ...LIST, sort: "name" }, instance: { id: "i1", tab: "history" } }],
  ])("%s", (url, part) => {
    const route = parseRoute(url);
    expect(route).toEqual(shown(part));
    expect(urlOf(route)).toBe(url);
  });
});

describe("a panel opened from Costs", () => {
  const from = "/costs?month=2026-11";
  const url = `/clusters/c1?from=${encodeURIComponent(from).replace(/%20/g, "+")}`;

  it("keeps the way back, and closing goes there", () => {
    const route = parseRoute(url);
    expect(route.list.from).toBe(from);
    expect(urlOf(route)).toBe(url);
    expect(createLinks(route.list).fleet()).toBe(from);
    expect(fleetUrl(route.list)).toBe("/fleet");
  });

  it("follows no other address", () => {
    expect(parseRoute("/clusters/c1?from=https%3A%2F%2Fexample.com").list.from).toBeUndefined();
    expect(parseRoute("/clusters/c1?from=%2Fcostsx").list.from).toBeUndefined();
  });
});

describe("an older or a wrong address goes to the right one", () => {
  it.each([
    ["/", "/fleet"],
    ["", "/fleet"],
    ["/metrics", "/fleet"],
    ["/clusters", "/fleet?show=clusters"],
    ["/clusters/", "/fleet?show=clusters"],
    ["/instances", "/fleet?show=instances"],
    ["/fleet/x", "/fleet"],
    ["/clusters/c1?tab=pods", "/clusters/c1/pods"],
    ["/clusters/c1?tab=nothing", "/clusters/c1"],
    ["/clusters/c1/nothing", "/clusters/c1"],
    ["/clusters/c1/overview", "/clusters/c1"],
    ["/clusters/c1/pods/default", "/clusters/c1/pods"],
    ["/clusters/c1/events/x/y", "/clusters/c1/events"],
    ["/clusters/c1/pods/default/api-0/containers/api?init=false", "/clusters/c1/pods/default/api-0/logs?container=api"],
    ["/clusters/c1/pods/default/api-0/nothing", "/clusters/c1/pods/default/api-0"],
    ["/clusters/c1/pods/default/api-0/overview", "/clusters/c1/pods/default/api-0"],
    ["/instances/i1/nothing", "/instances/i1"],
    ["/instances/i1/history/x?q=a", "/instances/i1?q=a"],
  ])("%s", (url, redirect) => {
    expect(parseRoute(url)).toEqual({ redirect });
    expect(parseRoute(redirect).redirect).toBeUndefined();
  });

  it("leaves the pages that are not Fleet alone", () => {
    expect(["/deployments", "/deployments/d1", "/config/rules/x", "/health"].map(parseRoute)).toEqual([null, null, null, null]);
  });

  it("ignores a list query it does not know, and does not fail on a broken escape", () => {
    expect(parseRoute("/fleet?show=x&dir=desc").list).toEqual(LIST);
    expect(parseRoute("/clusters/%E0%A4%A").cluster.id).toBe("%E0%A4%A");
  });
});

describe("building", () => {
  it("leaves out the usual values", () => {
    expect(fleetUrl()).toBe("/fleet");
    expect(fleetUrl(LIST)).toBe("/fleet");
    expect(clusterUrl("c1", "overview", LIST)).toBe("/clusters/c1");
    expect(instanceUrl("i1")).toBe("/instances/i1");
  });

  it("links keep the query of the list", () => {
    const links = createLinks({ ...LIST, q: "dev" });
    expect([links.fleet(), links.cluster("c1", "pods"), links.instance("i1"), links.pod("c1", "ns", "p", "logs", { tail: 50 })]).toEqual([
      "/fleet?q=dev",
      "/clusters/c1/pods?q=dev",
      "/instances/i1?q=dev",
      "/clusters/c1/pods/ns/p/logs?q=dev&tail=50",
    ]);
  });

  it("keeps the options of the logs out of the other tabs", () => {
    expect(podUrl("c1", "ns", "p", "events", LIST, { container: "api" })).toBe("/clusters/c1/pods/ns/p/events");
  });
});
