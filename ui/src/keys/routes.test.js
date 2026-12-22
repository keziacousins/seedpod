import { describe, expect, it } from "vitest";
import { createLinks, parseRoute } from "./routes.js";

const LIST = { show: "current", q: "", sort: "", dir: "asc" };

describe("URLs of the API keys (L8)", () => {
  it("reads the list, a key and the form", () => {
    expect(parseRoute("/keys")).toEqual({ list: LIST, key: null, creating: false });
    expect(parseRoute("/keys/4?show=all")).toEqual({ list: { ...LIST, show: "all" }, key: { id: "4" }, creating: false });
    expect(parseRoute("/keys/create?q=ci")).toEqual({ list: { ...LIST, q: "ci" }, key: null, creating: true });
    expect(parseRoute("/secrets")).toBeNull();
  });

  it("sends a wrong address to the list", () => {
    expect(parseRoute("/keys/abc")).toEqual({ redirect: "/keys" });
    expect(parseRoute("/keys/4/more?show=revoked")).toEqual({ redirect: "/keys?show=revoked" });
  });

  it("keeps the query of the list", () => {
    const links = createLinks({ ...LIST, show: "all", q: "a" });
    expect([links.list(), links.key(4), links.create()]).toEqual(["/keys?show=all&q=a", "/keys/4?show=all&q=a", "/keys/create?show=all&q=a"]);
  });
});
