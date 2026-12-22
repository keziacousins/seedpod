import { describe, expect, it } from "vitest";
import { path, readList, withList } from "./list-query.js";

const GROUPS = ["all", "mine"];
const read = (text) => readList(new URLSearchParams(text), GROUPS);

describe("L8: the query of a list", () => {
  it("reads what is there, and the usual value for what is not or is wrong", () => {
    expect(read("show=mine&q=a&sort=name&dir=desc")).toEqual({ show: "mine", q: "a", sort: "name", dir: "desc" });
    expect(read("show=theirs&dir=desc")).toEqual({ show: "all", q: "", sort: "", dir: "asc" });
  });

  it("leaves out what has its usual value", () => {
    expect(withList("/x", { show: "all", q: "", sort: "", dir: "asc" }, GROUPS)).toBe("/x");
    expect(withList("/x", read("show=mine&sort=name&dir=desc"), GROUPS, [["tail", "5"], ["previous", false]])).toBe(
      "/x?show=mine&sort=name&dir=desc&tail=5",
    );
  });

  it("encodes each part of a path", () => expect(path("a", "b/c")).toBe("/a/b%2Fc"));
});
