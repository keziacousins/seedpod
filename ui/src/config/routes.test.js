import { describe, expect, it } from "vitest";
import { createLinks, itemUrl, parseRoute } from "./routes.js";

const NONE = { show: "all", q: "", sort: "", dir: "asc" };

describe("the URLs of the Config page", () => {
  it("L8: reads the list, an item and its tab, with the query of the list", () => {
    expect(parseRoute("/config")).toEqual({ list: NONE, item: null });
    expect(parseRoute("/config/rules/main%20to%20dev?show=rules&q=main")).toEqual({
      list: { ...NONE, show: "rules", q: "main" },
      item: { kind: "rules", name: "main to dev", tab: "overview" },
    });
    expect(parseRoute("/config/profiles/exampleco-stack/yaml").item.tab).toBe("yaml");
    expect(parseRoute("/config/strategies/latest_only").item.kind).toBe("strategies");
  });

  it("L8: writes what it reads", () => {
    const list = { ...NONE, show: "profiles", sort: "name", dir: "desc" };
    const url = itemUrl("profiles", "a/b", "yaml", list);
    expect(url).toBe("/config/profiles/a%2Fb/yaml?show=profiles&sort=name&dir=desc");
    expect(parseRoute(url)).toEqual({ list, item: { kind: "profiles", name: "a/b", tab: "yaml" } });
    expect(createLinks(NONE).list()).toBe("/config");
  });

  it("keeps a name of dots from being a step in the path", () => {
    for (const name of [".", ".."]) {
      const url = itemUrl("rules", name, "", NONE);
      expect(new URL(url, "http://x").pathname).toBe(url);
      expect(parseRoute(url).item.name).toBe(name);
    }
  });

  it("mends an address that names nothing, and leaves other pages alone", () => {
    expect(parseRoute("/config/other/x?q=a")).toEqual({ redirect: "/config?q=a" });
    expect(parseRoute("/config/rules")).toEqual({ redirect: "/config" });
    expect(parseRoute("/config/strategies/x/yaml")).toEqual({ redirect: "/config/strategies/x" });
    expect(parseRoute("/config/rules/x/overview")).toEqual({ redirect: "/config/rules/x" });
    expect(parseRoute("/configs")).toBeNull();
    expect(parseRoute("/keys")).toBeNull();
  });
});
