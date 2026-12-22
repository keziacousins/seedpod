import { describe, expect, it } from "vitest";
import { GROUPS, eventRow } from "./model.js";

const at = "2026-12-22T09:24:41+00:00";
const event = (type, data) => ({ id: 1, type, timestamp: at, data });
const names = { clusters: new Map([["c1", "dev-stack"]]), instances: new Map([["i1", "build-2"]]), snapshots: new Map([["s1", "dev-seed"]]) };
const row = (type, data) => eventRow(event(type, data), names);
const inGroup = (id, item) => GROUPS.find((group) => group.id === id).test(item);

describe("a change of status", () => {
  it("says what happened, keeps the raw type and links the target by name", () => {
    const item = row("cluster_state_changed", { cluster_id: "c1", old_status: "active", new_status: "destroy-scheduled" });
    expect(item).toMatchObject({ name: "Cluster is to be destroyed", sub: "cluster_state_changed", detail: "Active to destroy scheduled", tone: "warn" });
    expect(item.about[0]).toMatchObject({ text: "dev-stack", href: "/clusters/c1" });
  });

  it("reads an empty old_status as a birth, and the same status twice as an update", () => {
    expect(row("instance_state_changed", { instance_id: "i1", old_status: "", new_status: "provisioning" }).detail).toBe("New, now provisioning");
    expect(row("instance_state_changed", { instance_id: "i1", old_status: "provisioning", new_status: "provisioning" })).toMatchObject({ name: "Instance was updated", detail: "Still provisioning" });
  });

  it("links a deployment, and its cluster under it", () => {
    const item = row("deployment_status_changed", { deployment_id: "d1234567890", cluster_id: "c1", old_status: "pending", new_status: "deploying" });
    expect(item.about.map(({ text, href, before }) => [before, text, href])).toEqual([
      ["", "d1234567", "/deployments/d1234567890"],
      ["on ", "dev-stack", "/clusters/c1"],
    ]);
  });

  it("shows an id that has no name", () => {
    expect(row("cluster_state_changed", { cluster_id: "abcdef123456", old_status: "", new_status: "provisioning" }).targetName).toBe("abcdef12");
  });
});

describe("workflow events", () => {
  it("shortens progress to the step, the message and what is ready", () => {
    const item = row("workflow_progress", {
      run_id: "r", cluster_id: "c1", workflow: "deploy-waves", step_path: "wave[0].ready", attempt: 3,
      message: "deploy.await_wave: poll", deployments: { api: "ready", web: "waiting" }, jobs: {},
    });
    expect(item.detail).toBe("deploy-waves, wave[0].ready: poll, 1 of 2 ready, attempt 3");
    expect(inGroup("main", item)).toBe(false);
    expect(inGroup("runs", item)).toBe(true);
  });

  it("keeps a failure in the first group, and does not invent a reason", () => {
    const item = row("job_failed", { run_id: "r", workflow: "provision-instance-tart", instance_id: "i1" });
    expect(item).toMatchObject({ name: "Workflow failed or was cancelled", detail: "provision-instance-tart", tone: "fail", targetName: "build-2" });
    expect(inGroup("main", item)).toBe(true);
    expect(inGroup("attention", item)).toBe(true);
    expect(inGroup("main", row("job_started", { workflow: "w", cluster_id: "c1" }))).toBe(false);
  });

  it("says that a run was not started", () => {
    expect(row("run_conflict", { workflow: "deploy", cluster_id: "c1", deployment_id: null, blocked_by_run_id: "x" }).detail).toBe("deploy: another run was still active");
  });
});

describe("the other events", () => {
  it("links the cluster and the snapshot of a restore", () => {
    const item = row("snapshot_restore_completed", { cluster_id: "c1", snapshot_id: "s1", status: "completed", services_restored: ["postgres"], error: null });
    expect(item.about.map((a) => a.href)).toEqual(["/clusters/c1", "/snapshots/s1"]);
    expect(item.detail).toBe("Restored postgres");
    expect(row("snapshot_restore_completed", { cluster_id: "c1", snapshot_id: "s1", status: "failed", error: "pg_restore failed" })).toMatchObject({ tone: "fail", detail: "pg_restore failed" });
  });

  it("says which provider did not answer", () => {
    expect(row("reconciliation_skipped", { cluster_id: "c1", provider: "tart", reason: "timeout" }).detail).toBe("tart did not answer: timeout");
  });

  it("has no target for the server and the connection", () => {
    expect(row("server_shutdown", { message: "m", grace_period: 2 }).about).toEqual([]);
    expect(row("reconnected", {}).detail).toBe("Events sent in the meantime are not here");
  });
});
