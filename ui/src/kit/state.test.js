import { describe, expect, it } from "vitest";
import { stateOf } from "./state.js";

const STATUSES = {
  cluster: "new provisioning active destroy-scheduled destroying destroyed destroy-failed failed zombie unmanaged",
  instance: "new provisioning active failed destroying destroyed destroy-failed zombie",
  deployment: "new pending deploying active failed superseded cancelled rejected destroyed",
  workflow: "pending running blocked compensating succeeded failed cancelled unknown",
};
const KNOWN = Object.entries(STATUSES).flatMap(([kind, list]) => list.split(" ").map((status) => [kind, status]));

describe("stateOf (S1, S2)", () => {
  it.each(KNOWN)("knows the %s status %s", (kind, status) => {
    const { tone, label } = stateOf(kind, status);
    expect(["ok", "busy", "warn", "fail", "idle"]).toContain(tone);
    expect(label).toBe(status[0].toUpperCase() + status.slice(1).replace("-", " "));
  });

  it.each([
    ["cluster", "destroy-scheduled", "warn"],
    ["cluster", "DESTROY_FAILED", "fail"],
    ["cluster", "zombie", "warn"],
    ["deployment", "cancelled", "idle"],
    ["deployment", "rejected", "fail"],
    ["deployment", "superseded", "idle"],
    ["workflow", "running", "busy"],
    ["workflow", "compensating", "warn"],
    ["workflow", "unknown", "warn"],
    ["snapshot", "ready", "ok"],
    ["pod", "Running", "ok"],
    ["pod", "Completed", "ok"],
    ["pod", "Init:0/2", "busy"],
    ["pod", "CrashLoopBackOff", "warn"],
    ["pod", "Init:ImagePullBackOff", "warn"],
    ["pod", "CreateContainerConfigError", "fail"],
    ["pod", "OOMKilled", "fail"],
  ])("%s %s is %s", (kind, status, tone) => {
    expect(stateOf(kind, status).tone).toBe(tone);
  });

  it("keeps Kubernetes' own word for a pod", () => {
    expect(stateOf("pod", "CrashLoopBackOff").label).toBe("CrashLoopBackOff");
  });

  it.each([
    ["cluster", "melted", "melted"],
    ["cluster", "constructor", "constructor"],
    ["spaceship", "active", "active"],
    ["pod", "Odd", "Odd"],
    ["cluster", null, "Unknown"],
    ["pod", undefined, "Unknown"],
  ])("an unknown status is idle and shown as it came: %s %s", (kind, status, label) => {
    expect(stateOf(kind, status)).toEqual({ tone: "idle", label });
  });
});
