import { expect, it } from "vitest";
import { parseRoute } from "./routes.js";

it("reads the URL of the Health page", () => {
  expect(parseRoute("/health")).toEqual({});
  expect(parseRoute("/activity")).toBeNull();
});
