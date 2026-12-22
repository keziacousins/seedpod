import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = fileURLToPath(new URL("../..", import.meta.url));
const read = (file) => readFileSync(src + file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const files = readdirSync(src, { recursive: true }).filter((file) => /^(kit|gallery)\//.test(file));
const css = files.filter((file) => file.endsWith(".css"));
const code = files.filter((file) => /\.jsx?$/.test(file) && !/\.test\./.test(file));

describe("the kit's styles", () => {
  it.each([...css, ...code].filter((file) => !file.endsWith("tokens.css")))("S7: %s has no colour of its own", (file) => {
    expect(read(file).match(/#[0-9a-f]{3,8}\b(?=[^\n]*[;"'])|\b(rgb|hsl|oklch|lab)a?\(/gi)).toBeNull();
  });

  it.each(css)("every class in %s starts with sp-", (file) => {
    const selectors = read(file).replace(/\{[^{}]*\}/g, "{}").replace(/@import[^;]*;/g, "");
    const classes = [...selectors.matchAll(/\.([a-z][\w-]*)/gi)].map((match) => match[1]);
    expect(classes.filter((name) => !/^sp(-|$)/.test(name) && name !== "dark" && name !== "light")).toEqual([]);
  });

  it("both themes set the same tokens", () => {
    const [dark, light] = ["dark", "light"].map((theme) => {
      const block = read("kit/styles/tokens.css").match(new RegExp(`\\.sp\\.${theme} \\{([^}]*)\\}`))[1];
      return [...block.matchAll(/(--[\w-]+):/g)].map((match) => match[1]);
    });
    expect(dark).toEqual(light);
  });
});
