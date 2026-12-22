import { describe, expect, it } from "vitest";
import { healthRows } from "./model.js";

const NOW = "2026-12-22T12:00:00+00:00";
const answer = (more) => ({
  status: "healthy", service: "seedpod", version: "2.4.2", timestamp: NOW,
  database: { connected: true, cluster_count: 1, deployment_count: 5, api_key_count: 3 },
  executor: { running: true, pending_outbox: 0, dead_outbox: 0 },
  timers: { running: true, next_fire_at: "2026-12-22T12:42:00+00:00" },
  engine: { active_runs: 1 },
  reconciler: { running: true, last_sync: "2026-12-22T11:55:00+00:00" },
  ...more,
});
const rows = (data, more, live = "on") => Object.fromEntries(healthRows({ data, error: null, asOf: Date.parse(NOW), ...more }, live).map((row) => [row.id, row]));

describe("the rows of the health", () => {
  it("marks what was found out, and nothing that is only a fixed value", () => {
    const found = rows(answer());
    expect(Object.keys(found)).toEqual(["api", "live", "database", "executor", "dead", "timers", "engine", "reconciler"]);
    expect(found.database.tone).toBeUndefined();
    expect(found.database.detail).toBe("1 cluster record, 5 deployment records, 3 API keys.");
    expect(found.engine.tone).toBeUndefined();
    expect([found.api.tone, found.live.tone, found.executor.tone, found.dead.tone, found.timers.tone, found.reconciler.tone]).toEqual(Array(6).fill("ok"));
    expect(found.timers.detail).toContain("Next one in 42m");
    expect(found.reconciler.detail).toBe("Last pass 5m ago.");
  });

  it("marks a stopped part and given-up work", () => {
    const found = rows(answer({
      executor: { running: false, pending_outbox: 4, dead_outbox: 2 },
      timers: { running: false, next_fire_at: null },
      reconciler: { running: false, last_sync: null },
    }), {}, "reconnecting");
    expect(found.executor).toMatchObject({ tone: "fail", state: "Stopped" });
    expect(found.executor.detail).toContain("4 items in the queue.");
    expect(found.dead).toMatchObject({ tone: "warn", state: "Needs attention" });
    expect(found.dead.detail).toContain("2 requests");
    expect(found.timers.tone).toBe("fail");
    expect(found.reconciler).toMatchObject({ tone: "warn", state: "Stopped" });
    expect(found.reconciler.detail).toContain("SEEDPOD_BACKGROUND_TASKS");
    expect(found.live).toMatchObject({ tone: "warn", state: "Reconnecting" });
  });

  it("says that a timer is late by the server's clock, and that nothing is scheduled", () => {
    expect(rows(answer({ timers: { running: true, next_fire_at: "2026-12-22T11:50:00+00:00" } })).timers).toMatchObject({ tone: "warn", state: "Late" });
    expect(rows(answer({ timers: { running: true, next_fire_at: "2026-12-22T11:59:30+00:00" } })).timers.tone).toBe("ok");
    expect(rows(answer({ timers: { running: true, next_fire_at: null } })).timers.detail).toBe("Nothing is scheduled.");
  });

  it("calls a reconciler late after 30 minutes without a pass, by the server's clock", () => {
    const at = (last_sync) => rows(answer({ reconciler: { running: true, last_sync } })).reconciler;
    expect(at("2026-12-22T11:30:00+00:00")).toMatchObject({ tone: "ok", state: "Running" });
    expect(at("2026-12-22T11:29:00+00:00")).toMatchObject({ tone: "warn", state: "Late" });
    expect(at("2026-12-20T12:00:00+00:00").detail).toContain("Last pass 2d ago.");
  });

  it("does not say that pages change when the work queue is stopped", () => {
    const stopped = answer({ executor: { running: false, pending_outbox: 0, dead_outbox: 0 } });
    expect(rows(stopped).live).toMatchObject({ tone: "warn", state: "Connected", detail: "Connected, but the work queue sends no changes." });
  });

  it("says that a key may not get live updates", () => {
    expect(rows(answer(), {}, "denied").live).toMatchObject({ tone: "warn", state: "Not allowed", detail: "This key may not get live updates. Reload a page to see changes." });
  });

  it("keeps the last answer, without its marks, when a request fails", () => {
    const found = rows(answer(), { error: { message: "Made to fail", status: 500 } });
    expect(found.api).toMatchObject({ tone: "fail", state: "Failing", detail: "Made to fail." });
    expect(found.executor).toMatchObject({ tone: "idle", state: "Running" });
    expect(found.executor.stateNote.text).toMatch(/^As of \d\d:\d\d:\d\d$/);
    expect(found.live.tone).toBe("ok");
  });

  it("is empty until there is an answer or a failure", () => {
    expect(healthRows({ data: null, error: null, asOf: null }, "on")).toEqual([]);
    expect(rows(null, { error: { message: "The server could not be reached" } }).api.state).toBe("Not answering");
  });
});
