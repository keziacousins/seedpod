import { describe, expect, it } from "vitest";
import { listUrl, parseRoute } from "./routes.js";

describe("the URL of the Activity page", () => {
  it("reads and writes the query of the list", () => {
    const url = "/activity?show=runs&q=ssh&sort=time&dir=desc";
    expect(listUrl(parseRoute(url).list)).toBe(url);
    expect(parseRoute("/activity?show=nothing").list.show).toBe("main");
    expect(listUrl(parseRoute("/activity?show=main").list)).toBe("/activity");
  });

  it("sends a longer address to the list, and leaves other pages alone", () => {
    expect(parseRoute("/activity/x?q=a")).toEqual({ redirect: "/activity?q=a" });
    expect(parseRoute("/health")).toBeNull();
  });
});
