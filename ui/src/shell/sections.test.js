import { describe, expect, it } from "vitest";
import { NAV, describePage } from "./sections.js";

describe("describePage", () => {
  it.each([
    ["/deployments", "deployments", "Deployments"],
    ["/deployments/4c1e9a77?x=1", "deployments", "Deployments / Deployment 4c1e9a77"],
    ["/keys/create", "keys", "API keys / Create API key"],
    ["/keys/12", "keys", "API keys / API key 12"],
    ["/config?tab=rules", "config", "Config"],
    ["/config/rules/main%20to%20dev", "config", "Config / main to dev"],
    ["/activity", "activity", "Activity"],
  ])("%s", (url, section, crumbs) => {
    const page = describePage(url);
    expect(page.section).toBe(section);
    expect(page.crumbs.map(({ label }) => label).join(" / ")).toBe(crumbs);
  });

  it("knows no page for another address", () => {
    expect([describePage("/nothing"), describePage("/"), describePage("/fleet")]).toEqual([null, null, null]);
  });

  it("every item of the nav has its own id", () => {
    const ids = NAV.flat().map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
