import { describe, expect, it } from "vitest";
import { toYaml } from "./yaml.js";

describe("writing YAML", () => {
  it("writes maps, lists and lists of maps", () => {
    const value = { version: "1.0", services: { api: { port: 8000, external: false } }, tags: ["a", "b"], rows: [{ a: 1, b: null }] };
    expect(toYaml(value)).toBe(
      'version: "1.0"\nservices:\n  api:\n    port: 8000\n    external: false\ntags:\n  - a\n  - b\nrows:\n  - a: 1\n    b: null\n',
    );
  });

  it("quotes every text that could be read as something else", () => {
    for (const text of ["", "true", "No", "null", "1", "1.0", "2026-01-02", "1:30", "~", "*", "- a", "a: b", "a #b", " a", "a\nb", "{{ x }}"]) {
      expect(toYaml({ k: text })).toBe(`k: ${JSON.stringify(text)}\n`);
    }
    expect(toYaml({ k: "exampleco-api", "v*.*.*": "branch name" })).toBe('k: exampleco-api\n"v*.*.*": branch name\n');
    expect(toYaml({ k: "a\u2028b" })).toBe('k: "a\\u2028b"\n');
  });

  it("writes what is empty", () => {
    expect(toYaml({ a: {}, b: [], c: [[]] })).toBe("a: {}\nb: []\nc:\n  - []\n");
    expect(toYaml({})).toBe("{}\n");
  });
});
