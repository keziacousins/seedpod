import { expect, it } from "vitest";
import { pods } from "../gallery/sample.js";
import { splitPodName } from "./pod-name.js";

it.each([
  ["api-6d9f7c8b5-x2k4q", "api", "6d9f7c8b5-x2k4q"],
  ["api-2-6d9f7c8b5-x2k4q", "api-2", "6d9f7c8b5-x2k4q"],
  ["db-0", "db", "0"],
  ["tailscale-9zqtl", "tailscale", "9zqtl"],
  ["backup-29384756-x2k4q", "backup", "29384756-x2k4q"],
  ["web-service-proxy", "web-service-proxy", ""],
  ["plain", "plain", ""],
])("%s", (name, short, rest) => expect(splitPodName(name)).toEqual([short, rest]));

it("splits every pod of the sample data", () => {
  expect(pods.map(({ name }) => splitPodName(name)).filter(([, rest]) => !rest)).toEqual([]);
});
