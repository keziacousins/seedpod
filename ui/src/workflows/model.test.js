import { describe, expect, it } from "vitest";
import {
  cancelNote, errorText, leftBehind, noStepsText, progressText, RUN_GROUPS, runFacts, runNote, runRows, runState,
  secondsText, STEP_GROUPS, stepFacts, stepRows, timerRows, undoText, valueText,
} from "./model.js";

const NOW = Date.parse("2026-12-20T12:00:00+00:00");
const at = (minutes) => new Date(NOW + minutes * 60000).toISOString();
const names = {
  cluster: new Map([["c1", { id: "c1", slug: "dev-stack" }]]),
  instance: new Map([["i1", { id: "i1", slug: "build-1", status: "destroy-failed" }]]),
};

const run = (status, more) => ({
  id: "1180c0de-5eed", workflow: "deploy-waves", cluster_id: "c1", instance_id: null, deployment_id: null, status,
  failed_step: null, error: null, undo_incomplete: null, created_at: at(-10), started_at: at(-10), finished_at: at(-5),
  ...more,
});
const step = (path, status, more) => ({
  path, verb: "kube.apply_docs", status, attempt: 1, interrupted_count: 0, undo_status: null, undoable: false,
  error: null, started_at: at(-10), finished_at: at(-9), retry: null, timeout_seconds: null, gate: null,
  repeats: false, input: [], output: null, ...more,
});

describe("a run", () => {
  it("has the state of its status, but a restore that lost the cluster is unknown", () => {
    expect(runState(run("compensating"))).toEqual({ tone: "warn", state: "Compensating" });
    const lost = run("failed", { workflow: "snapshot-restore", error: { kind: "unreachable", message: "no answer" } });
    expect(runState(lost)).toEqual({ tone: "warn", state: "Unknown" });
  });

  it("says when something may be left behind", () => {
    expect(leftBehind(run("failed"))).toBe("");
    expect(leftBehind(run("failed", { undo_incomplete: ["create", "dns"] }))).toContain("did not finish for create, dns");
    const gaveUp = { workflow: "provision-digitalocean", error: { kind: "unreachable" } };
    expect(leftBehind(run("failed", gaveUp))).toContain("without undoing anything");
    expect(leftBehind(run("failed", { workflow: "destroy-cloud" }))).toContain("cost money");
    expect(leftBehind(run("succeeded", { workflow: "destroy-cloud" }))).toBe("");
  });

  it("is a row with its target by name, and counts while it runs", () => {
    const [row, other] = runRows(
      [run("running", { finished_at: null, deployment_id: "4c1e9a77-x" }), run("failed", { error: { kind: "permanent", message: "boom" }, cluster_id: "gone-0000" })],
      names,
      NOW,
    );
    expect(row).toMatchObject({ name: "deploy-waves", sub: "Run 1180c0de", target: "dev-stack 4c1e9a77", took: "10m" });
    expect(row.on.href).toBe("/clusters/c1");
    expect(other).toMatchObject({ target: "gone-000", step: "boom", took: "5m" });
  });

  it("is in the groups of its status", () => {
    const groups = (record) => RUN_GROUPS.filter((group) => group.test({ record })).map(({ id }) => id);
    expect(groups(run("pending"))).toEqual(["all", "running"]);
    expect(groups(run("blocked"))).toEqual(["all", "running", "attention"]);
    expect(groups(run("failed"))).toEqual(["all", "failed"]);
    expect(groups(run("failed", { undo_incomplete: ["create"] }))).toEqual(["all", "attention", "failed"]);
  });

  it("says what it waits for, and that it goes on by itself", () => {
    expect(runNote(run("blocked")).text).toContain("tries again by itself");
    expect(runNote(run("blocked", { failed_step: "ssh" })).title).toContain("while it undoes");
    expect(runNote(run("compensating")).title).toBe("Undoing");
    expect(runNote(run("running", { steps: [step("apply", "gating")] })).title).toBe("Running apply");
    expect(runNote(run("succeeded"))).toBeNull();
    expect(cancelNote(run("running", { cancel_requested: true }))).toContain("A cancel was asked for");
    expect(cancelNote(run("compensating", { cancel_requested: true }))).toContain("undo goes on");
    expect(cancelNote(run("cancelled", { cancel_requested: true }))).toBe("");
  });

  it("says who started it only when the server records it", () => {
    const by = (record) => runFacts(record, names, NOW).find(({ label }) => label === "Started by").value;
    expect(by(run("succeeded", { initiated_by: null }))).toBe("Seedpod; no person is recorded");
    expect(by(run("succeeded", { initiated_by: "api:demo" }))).toBe("api:demo");
    expect(errorText({ kind: "cancelled" })).toBe("cancelled");
  });

  it("says why it has no steps", () => {
    expect(noStepsText(run("succeeded", { workflow: "snapshot-restore" }))).toContain("in one go");
    expect(noStepsText(run("failed", { definition_matches: false }))).toContain("not known");
  });
});

describe("the steps", () => {
  it("are rows, and one that was left unfinished says so", () => {
    const steps = [step("a", "failed_continued"), step("wave[*].apply", "not_started", { started_at: null, finished_at: null, attempt: null, repeats: true }), step("b", "running", { finished_at: null })];
    const rows = stepRows(run("failed", { steps }), NOW);
    expect(rows.map(({ state }) => state)).toEqual(["Failed, went on", "Not started", "Did not finish"]);
    expect(rows[1]).toMatchObject({ sub: "kube.apply_docs, repeats", took: "" });
    expect(rows[2].took).toBe("");
    expect(stepRows(run("running", { steps }), NOW)[2].took).toBe("10m");
  });

  it("group into failed and undone", () => {
    const groups = (record) => STEP_GROUPS.filter((group) => group.test({ record })).map(({ id }) => id);
    expect(groups(step("a", "succeeded", { undo_status: "done" }))).toEqual(["all", "undone"]);
    expect(groups(step("a", "succeeded", { undo_status: "failed" }))).toEqual(["all", "failed"]);
    expect(groups(step("a", "failed_continued"))).toEqual(["all", "failed"]);
  });

  it("say the undo in words", () => {
    const say = (more, status = "failed") => undoText(step("a", "succeeded", more), run(status));
    expect(say({ undo_status: "done" })).toBe("Undone");
    expect(say({ undo_status: "failed", undoable: true })).toContain("cost money");
    expect(say({ undo_status: "skipped", undoable: true })).toContain("may still be there");
    expect(say({ undo_status: "skipped" })).toBe("This step has no undo");
    expect(say({ undoable: true }, "compensating")).toBe("Not undone yet");
    expect(say({ undoable: null })).toContain("does not have the verb");
  });

  it("give the attempt of how many, and the times in words", () => {
    const retry = { max_attempts: 3 };
    const gate = { interval_seconds: 5, timeout_seconds: 300 };
    const facts = Object.fromEntries(
      stepFacts(step("a", "succeeded", { attempt: 2, retry, gate }), run("succeeded"), NOW).map(({ label, value }) => [label, value]),
    );
    expect(facts).toMatchObject({ Attempt: "2 of 3", "Checks every": "5 seconds", "Gives up after": "5 minutes", Tries: "At most 3" });
    expect([secondsText(1), secondsText(90), secondsText(3600)]).toEqual(["1 second", "1m 30s", "1 hour"]);
  });

  it("write values and progress as one line", () => {
    expect(valueText(["api", "web"])).toBe("api, web");
    expect(valueText({ droplet: "1" })).toBe('{ "droplet": "1" }');
    expect(valueText("")).toBe('""');
    expect(valueText(0)).toBe("0");
    expect(progressText({ message: "deploy.await_wave: poll", deployments: { api: "ready", worker: "waiting" } })).toBe(
      "1 of 2 ready. Waiting for worker",
    );
    expect(progressText({ message: "deploy.restore_snapshot: restore attempt did not complete", error: "no pod" })).toBe(
      "restore attempt did not complete. no pod",
    );
  });
});

describe("the timers", () => {
  const timer = (type, id, key, minutes) => ({ aggregate_type: type, aggregate_id: id, timer_key: key, fire_at: at(minutes) });

  it("say what happens, when, and what is overdue", () => {
    const rows = timerRows(
      [timer("cluster", "c1", "ttl", 90), timer("cluster", "c1", "destroy", -5), timer("instance", "i1", "expiry", -0.5), timer("cluster", "c1", "new", 1)],
      names,
      NOW,
    );
    expect(rows.map(({ due }) => due)).toEqual(["In 1h 30m", "Overdue by 5m", "Due now", "In 1m"]);
    expect(rows.map(({ overdue }) => overdue)).toEqual([false, true, false, false]);
    expect(rows[0]).toMatchObject({ name: "dev-stack", href: "/clusters/c1" });
    expect(rows[0].action).toContain("time to live ends");
    expect(rows[2].action).toBe("Tries again to destroy the instance. The last try failed.");
    expect(rows[3].action).toContain('"new"');
  });
});
