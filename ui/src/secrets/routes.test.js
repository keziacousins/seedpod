import { describe, expect, it } from "vitest";
import { createLinks, parseRoute, secretUrl } from "./routes.js";

const EMPTY = { show: "", q: "", sort: "", dir: "asc" };

describe("URLs of the secrets (L8)", () => {
  it("reads the list and a secret", () => {
    expect(parseRoute("/secrets")).toEqual({ list: EMPTY, secret: null });
    expect(parseRoute("/secrets/staging/SMTP_PASSWORD?show=ephemeral&q=sm")).toEqual({
      list: { ...EMPTY, show: "ephemeral", q: "sm" },
      secret: { environment: "staging", key: "SMTP_PASSWORD" },
    });
    expect(parseRoute("/keys")).toBeNull();
  });

  it("codes a name, and reads it back", () => {
    const url = secretUrl("staging", "a/b c?#%");
    expect(url).toBe("/secrets/staging/a%2Fb%20c%3F%23%25");
    expect(parseRoute(url).secret.key).toBe("a/b c?#%");
  });

  it("sends a wrong address to the list", () => {
    expect(parseRoute("/secrets/staging")).toEqual({ redirect: "/secrets?show=staging" });
    expect(parseRoute("/secrets/staging/A/more?q=x")).toEqual({ redirect: "/secrets?q=x" });
  });

  it("keeps the query of the list", () => {
    const links = createLinks({ ...EMPTY, show: "production", sort: "name", dir: "desc" });
    expect(links.list()).toBe("/secrets?show=production&sort=name&dir=desc");
    expect(links.secret("production", "K")).toBe("/secrets/production/K?show=production&sort=name&dir=desc");
  });
});
