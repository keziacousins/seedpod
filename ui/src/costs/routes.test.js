import { describe, expect, it } from "vitest";
import { costsUrl, parseRoute } from "./routes.js";

describe("the URLs of Costs", () => {
  it.each(["/costs", "/costs?month=2026-11", "/costs?month=2026-11&by=created_by&q=api&sort=hours&dir=desc"])(
    "%s is read and written back the same",
    (url) => expect(costsUrl(parseRoute(url).view)).toBe(url),
  );

  it("takes no month or split that is not one", () => {
    expect(parseRoute("/costs?month=2026-13&by=colour").view).toMatchObject({ month: "", by: "environment" });
    expect(parseRoute("/fleet")).toBe(null);
  });
});
