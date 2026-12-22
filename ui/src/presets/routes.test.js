import { describe, expect, it } from "vitest";
import { createLinks, parseRoute, presetUrl } from "./routes.js";

const NONE = { show: "all", q: "", sort: "", dir: "asc" };

describe("the URLs of the Presets page", () => {
  it("L8: reads the list and a preset, with the query of the list", () => {
    expect(parseRoute("/presets")).toEqual({ list: NONE, preset: null });
    expect(parseRoute("/presets/a%201?q=web&sort=uses&dir=desc")).toEqual({
      list: { show: "all", q: "web", sort: "uses", dir: "desc" },
      preset: { id: "a 1" },
    });
  });

  it("L8: writes what it reads", () => {
    const list = { ...NONE, q: "a b", sort: "name" };
    expect(presetUrl("x/y", list)).toBe("/presets/x%2Fy?q=a+b&sort=name");
    expect(parseRoute(presetUrl("x/y", list))).toEqual({ list, preset: { id: "x/y" } });
    expect(createLinks(NONE).list()).toBe("/presets");
  });

  it("sends an address that is too long to the preset, and leaves other pages alone", () => {
    expect(parseRoute("/presets/1/history?q=a")).toEqual({ redirect: "/presets/1?q=a" });
    expect(parseRoute("/presetsx")).toBeNull();
    expect(parseRoute("/keys")).toBeNull();
  });
});
