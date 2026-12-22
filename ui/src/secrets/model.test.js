import { describe, expect, it } from "vitest";
import { changeText, chooseEnvironment, deleteText, environmentGroups, nameError, secretRows, unreachable } from "./model.js";

const environments = [{ name: "local" }, { name: "ephemeral" }, { name: "staging" }];

describe("the secrets", () => {
  it("makes rows without a value", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    const [row] = secretRows(
      [{ key_name: "K", environment: "staging", key_class: "DEV", created_at: "2026-12-20T12:00:00Z", updated_at: "2026-12-22T09:00:00Z" }],
      now,
    );
    expect(row).toMatchObject({ id: "K", name: "K", tone: "none", made: "2d ago", changed: "3h ago", keyClass: "DEV" });
    expect(row).not.toHaveProperty("value");
    expect(secretRows(undefined, now)).toEqual([]);
  });

  it("chooses the environment of the list", () => {
    expect(chooseEnvironment({ show: "local", open: "staging", environments })).toBe("local");
    expect(chooseEnvironment({ show: "", open: "staging", environments })).toBe("staging");
    expect(chooseEnvironment({ show: "", environments })).toBe("ephemeral");
    expect(chooseEnvironment({ show: "", environments: [{ name: "staging" }] })).toBe("staging");
    expect(chooseEnvironment({ show: "" })).toBeNull();
  });

  it("passes over an environment that the server does not name, and offers no group for it", () => {
    expect(chooseEnvironment({ show: "other", environments })).toBe("ephemeral");
    expect(chooseEnvironment({ show: "other", open: "staging", environments })).toBe("staging");
    expect(chooseEnvironment({ show: "other" })).toBe("other");
    expect(environmentGroups([{ name: "staging" }], "other").map(({ name }) => name)).toEqual(["staging"]);
    expect(environmentGroups(undefined, "other")).toEqual([{ name: "other" }]);
    expect(environmentGroups(undefined, null)).toEqual([]);
  });

  it("refuses names that the API cannot reach", () => {
    for (const name of [".", ".."]) expect(unreachable(name)).toBe(true);
    for (const name of ["a.b", "a/b"]) expect(unreachable(name)).toBe(false);
    expect(nameError("")).toBe("Give the secret a name.");
    expect(nameError("x".repeat(256))).toBe("Use at most 255 characters.");
    expect(nameError("..")).toContain('".."');
    expect(nameError("a/b")).toBe("");
    expect(nameError("DATABASE_URL")).toBe("");
  });

  it("says what changing and deleting do not do", () => {
    expect(changeText("staging")).toContain("Redeploy uses the old one again");
    expect(deleteText("staging")).toContain("Running clusters and instances keep their copy");
  });
});
