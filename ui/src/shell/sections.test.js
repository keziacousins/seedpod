import { describe, expect, it } from "vitest";
import { NAV, describePage } from "./sections.js";

describe("describePage", () => {
  it.each([
    ["/health", "health", "Health"],
    ["/config?tab=rules", "config", "Config"],
    ["/config/rules/main%20to%20dev", "config", "Config / main to dev"],
    ["/activity", "activity", "Activity"],
  ])("%s", (url, section, crumbs) => {
    const page = describePage(url);
    expect(page.section).toBe(section);
    expect(page.crumbs.map(({ label }) => label).join(" / ")).toBe(crumbs);
  });

  it("knows no page for another address", () => {
    expect([describePage("/nothing"), describePage("/")]).toEqual([null, null]);
  });

  it("every item of the nav has its own id", () => {
    const ids = NAV.flat().map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
