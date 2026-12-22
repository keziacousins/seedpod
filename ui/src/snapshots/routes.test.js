import { describe, expect, test } from "vitest";
import { listUrl, parseRoute, snapshotUrl } from "./routes.js";

const plain = { show: "all", q: "", sort: "", dir: "asc" };

describe("parseRoute", () => {
  test("reads the list and a snapshot", () => {
    expect(parseRoute("/snapshots")).toEqual({ list: plain, id: null });
    expect(parseRoute("/snapshots/s1?show=auto&q=nightly&sort=size&dir=desc#x")).toEqual({
      list: { show: "auto", q: "nightly", sort: "size", dir: "desc" },
      id: "s1",
    });
  });

  test("leaves other pages alone and corrects a longer address", () => {
    expect(parseRoute("/secrets")).toBeNull();
    expect(parseRoute("/snapshots/s1/more?q=a")).toEqual({ redirect: "/snapshots/s1?q=a" });
  });

  test("an unknown group is the first one", () => {
    expect(parseRoute("/snapshots?show=nonsense").list.show).toBe("all");
  });
});

test("an address leaves out what is usual", () => {
  expect(listUrl(plain)).toBe("/snapshots");
  expect(snapshotUrl("a b", { ...plain, show: "manual" })).toBe("/snapshots/a%20b?show=manual");
});
