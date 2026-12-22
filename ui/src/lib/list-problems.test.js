import { describe, expect, it } from "vitest";
import { listProblems } from "./list-problems.js";

describe("E4: failures of the lists", () => {
  const ok = { data: {}, error: null, asOf: 5 };
  const failed = (status, message, asOf) => ({ data: asOf ? {} : null, asOf, error: Object.assign(new Error(message), { status }) });
  const problems = (clusters, instances) => listProblems([{ label: "clusters", resource: clusters }, { label: "instances", resource: instances }]);

  it("none", () => expect(problems(ok, ok)).toEqual({ error: null, notes: [] }));
  it("one part, with the age of its rows", () => {
    expect(problems(failed(500, "HTTP 500", 7), ok).error).toEqual({ message: "Could not load the clusters: HTTP 500.", asOf: 7 });
  });
  it("both in the same way are one sentence", () => {
    expect(problems(failed(500, "x"), failed(500, "x")).error.message).toBe("Could not load the clusters and instances: x.");
  });
  it("a key that may see one kind only gets a note", () => {
    expect(problems(ok, failed(403, "No permission"))).toEqual({ error: null, notes: ["The instances are not shown: No permission."] });
  });
  it("a key that may see nothing gets an error", () => {
    expect(problems(failed(403, "No"), failed(403, "No")).error.message).toBe("Could not load the clusters and instances: No.");
  });
});
