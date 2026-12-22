import { describe, expect, it } from "vitest";
import { clusters, deployments, workflows } from "../gallery/sample.js";
import {
  actionsFor, busyOn, cancelText, changedLabel, deploymentRows, factsOf, isCurrent, isFailed, redeployText,
  retriggerText, runText, runsOf, shortId, stuckNote,
} from "./model.js";

const [active, , pending, failed, superseded] = deployments;
const byId = new Map(clusters.map((row) => [row.id, row]));
const on = { status: "active" };
const statuses = ["new", "pending", "deploying", "active", "failed", "superseded", "cancelled", "rejected", "destroyed"];

describe("the rows", () => {
  it("name a cluster by its name, or by its ID when it is not known", () => {
    expect(deploymentRows([active], byId)[0]).toMatchObject({ name: "4c1e9a77", sub: "exampleco-stack", cluster: "dev-stack", clusterKnown: true });
    expect(deploymentRows([active])[0]).toMatchObject({ cluster: "c7e1f0a2", clusterKnown: false });
  });

  it("shorten a long ID", () => expect(shortId("a8d41f07-5c2e-4b8a-9f31-0c6e2d7a9b15")).toBe("a8d41f07"));

  it("are current as the server's show_history has it, and failed when failed or rejected", () => {
    expect(statuses.filter((status) => !isCurrent({ status }))).toEqual(["superseded", "destroyed"]);
    expect(statuses.filter((status) => isFailed({ status }))).toEqual(["failed", "rejected"]);
  });
});

describe("the actions", () => {
  it("Cancel only for pending and deploying", () => {
    expect(statuses.filter((status) => actionsFor({ status }, on).cancel)).toEqual(["pending", "deploying"]);
  });

  it("Retrigger and Redeploy only with stored manifests", () => {
    expect(actionsFor({ status: "rejected", spec_ref: null }, on)).toEqual({ cancel: false, retrigger: false, redeploy: false });
    expect(actionsFor(superseded, on)).toEqual({ cancel: false, retrigger: true, redeploy: true });
  });

  it("Redeploy only on an active cluster, or one that cannot be read", () => {
    const can = (cluster) => actionsFor(failed, cluster).redeploy;
    expect([can(on), can(null), can(undefined), can({ status: "destroyed" }), can({ status: "provisioning" })]).toEqual([true, true, false, false, false]);
  });

  it("know what else is being deployed", () => {
    expect(busyOn([active, { ...pending, status: "deploying" }])).toEqual(["61ab30c4"]);
    expect(redeployText(on, "dev-stack", ["61ab30c4"])).toContain("Deployment 61ab30c4 is being deployed");
    expect(retriggerText(active.audit_history[0], ["61ab30c4"])).toContain("would not start a second one");
  });
});

describe("F3: what the dialogs say", () => {
  it("Retrigger, also for a preset", () => {
    expect(retriggerText(active.audit_history[0], [])).toContain("branch main of exampleco/stack");
    expect(retriggerText({ triggering_repo: "preset:nightly", triggering_branch: "main" }, [])).toContain("the preset is not used");
  });

  it("Redeploy, also when the cluster cannot be read", () => {
    expect(redeployText(on, "dev-stack", [])).toContain("overwrites the data");
    expect(redeployText(null, "c7e1f0a2", [])).toContain("cannot be read");
  });

  it("Cancel says more for a rollout than for one that waits", () => {
    expect(cancelText(pending, "orders-preview", [])).toContain("is not stopped or destroyed");
    const text = cancelText({ status: "deploying" }, "staging", ["61ab30c4"]);
    expect(text).toContain("rolls back every Deployment in its default namespace");
    expect(text).toContain("Cancel can stop that one instead");
    expect(cancelText(active, "x", [])).toBe("This deployment is not in progress any more.");
  });
});

describe("the overview", () => {
  const links = { cluster: "/c", profile: (name) => `/p/${name}`, strategy: (name) => `/s/${name}`, deployment: (id) => `/d/${id}` };
  const labels = (deployment) => factsOf(deployment, { name: "x", links }).map(({ label }) => label);

  it("labels the time of the last change by the status", () => {
    expect(["pending", "deploying", "active", "superseded"].map(changedLabel)).toEqual([undefined, "Rollout started", "Became active", "Replaced"]);
  });

  it("has the facts, and a preset in place of its made-up repository and commit", () => {
    expect(labels(superseded)).toEqual(["Cluster", "Environment", "Repository", "Branch", "Commit", "Profile", "Strategy", "Deployed by", "Deployed", "Replaced", "Replaced by", "Spec ref", "ID"]);
    const preset = { ...active, audit_history: [{ ...active.audit_history[0], triggering_repo: "preset:nightly" }] };
    expect(labels(preset)).toContain("Preset");
    expect(labels(preset)).not.toContain("Commit");
  });

  it("finds the runs of one deployment", () => {
    const { deploy, rollback } = runsOf(workflows, "2f60d1b8");
    expect(runText(deploy)).toBe("Failed at wave[1].ready, run 1179");
    expect(rollback).toBeUndefined();
  });

  it("warns about a deployment that will never finish", () => {
    const now = Date.parse(pending.updated_at) + 120000;
    expect(stuckNote(pending, { cluster: { status: "destroyed" }, now }).text).toBe("The cluster is destroyed.");
    expect(stuckNote(pending, { cluster: { status: "provisioning" }, now })).toBeNull();
    const deploying = { ...pending, status: "deploying" };
    expect(stuckNote(deploying, { runs: {}, now }).title).toBe("No workflow run for this deployment");
    expect(stuckNote(deploying, { runs: {}, now: now - 100000 })).toBeNull();
    expect(stuckNote(deploying, { runs: { deploy: {} }, now })).toBeNull();
    expect(stuckNote(deploying, { now })).toBeNull(); // the runs cannot be read
  });
});
