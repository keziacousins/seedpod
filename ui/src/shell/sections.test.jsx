import { describe, expect, it } from "vitest";
import { findPage } from "./pages.js";
import { NAV } from "./sections.js";

describe("the nav", () => {
  const items = NAV.flat();

  it("gives every item its own id", () => {
    expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
  });

  it.each(items.map(({ id, href }) => [href, id]))("%s has a page", (href, id) => {
    expect(findPage(href).section).toBe(id);
  });

  it("knows no page for another address", () => {
    expect([findPage("/nothing"), findPage("/")]).toEqual([null, null]);
  });
});
