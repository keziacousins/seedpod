import { describe, expect, it } from "vitest";
import { clusters, deployments, workflows } from "../gallery/sample.js";
import {
  actionsFor, busyOn, cancelText, changedLabel, deploymentRows, factsOf, isCurrent, isFailed, redeployText,
  retriggerText, runText, runsOf, shortId, stuckNote, activeRun, failureTitle,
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

});

const run = (workflow, status, deployment_id = "61ab30c4-x", cluster_id = "c1") => ({ id: "r", workflow, status, deployment_id, cluster_id });
const busy = (workflows) => busyOn({ clusterId: "c1", workflows });
const free = { block: "", warn: "" };

describe("what else runs on the cluster", () => {
  it("is a run that is not finished", () => {
    for (const status of ["pending", "running", "blocked", "compensating"]) expect(activeRun([run("deploy-waves", status)], "c1")).toBeDefined();
    for (const status of ["succeeded", "failed", "cancelled"]) expect(activeRun([run("deploy-waves", status)], "c1")).toBeUndefined();
    expect(activeRun([run("deploy-waves", "running")], "c2")).toBeUndefined();
  });

  it("blocks with the name of what runs", () => {
    expect(busy([run("deploy-waves", "running")]).block).toBe("Deployment 61ab30c4 is being deployed on this cluster. A second one would not start. Wait, or cancel it.");
    expect(busy([run("deploy-rollback", "pending", "61ab30c4-x")]).block).toBe("A rollback is running on this cluster. Wait until it is finished.");
    expect(busy([run("destroy-cloud", "running", null)]).block).toBe("The cluster is being destroyed.");
    expect(busy([run("something", "running", null)]).block).toContain("The workflow something is running");
  });

  it("does not block for a stuck sibling when the runs say nothing runs", () => {
    expect(busyOn({ clusterId: "c1", workflows: [], siblings: [{ deployment_id: "s", status: "deploying" }] })).toEqual(free);
  });

  it("only warns without the runs", () => {
    const warned = busyOn({ clusterId: "c1", siblings: [{ deployment_id: "61ab30c4-x", status: "deploying" }] });
    expect(warned.block).toBe("");
    expect(warned.warn).toContain("61ab30c4 is at Deploying");
    expect(busyOn({ clusterId: "c1", siblings: [] })).toEqual(free);
    expect(busyOn({ clusterId: "c1", siblingsFailed: true })).toEqual({ block: "", warn: "Seedpod could not check whether another deployment is running here." });
    expect(busyOn({ clusterId: "c1" })).toEqual(free);
  });
});

describe("F3: what the dialogs say", () => {
  it("Retrigger, also from a preset and while the cluster is being created", () => {
    const text = retriggerText(active.audit_history[0], on, free);
    expect(text).toContain("for branch main of exampleco/stack, with the same commit.");
    expect(text).not.toContain("another one");
    expect(retriggerText(active.audit_history[0], { status: "provisioning" }, free)).toContain("Seedpod creates another one");
    const preset = retriggerText({ triggering_repo: "preset:nightly", triggering_branch: "main" }, on, free);
    expect(preset).toMatch(/^The preset is not used again\./);
    expect(preset).not.toContain("preset:");
  });

  it("Redeploy, also when the cluster cannot be read", () => {
    expect(redeployText(on, "dev-stack", free)).toContain("overwritten again");
    expect(redeployText(null, "c7e1f0a2", free)).toContain("cannot be read");
    expect(redeployText(on, "dev-stack", { block: "Busy.", warn: "" })).toBe("Busy.");
  });

  it("Cancel says more for a rollout than for one that waits", () => {
    const at = { cluster: on, name: "staging" };
    expect(cancelText(pending, at)).toBe("Seedpod will not deploy this. Cluster staging stays, and can cost money until it is destroyed. You cannot undo this.");
    expect(cancelText(pending, { ...at, cluster: { status: "destroyed" } })).toContain("is destroyed already");
    const deploying = { deployment_id: "me", status: "deploying" };
    expect(cancelText(deploying, at)).toContain("stops the rollout on cluster staging");
    expect(cancelText(deploying, { ...at, stalled: true })).not.toContain("stops the rollout");
    expect(cancelText(deploying, { ...at, run: run("deploy-waves", "running", "me") })).not.toContain("instead");
    expect(cancelText(deploying, { ...at, run: run("deploy-waves", "running") })).toContain("Deployment 61ab30c4 is being deployed here. Cancel can stop that one instead.");
    expect(cancelText(deploying, { ...at, run: run("deploy-rollback", "running") })).toContain("rollback of deployment 61ab30c4");
    expect(cancelText(active, at)).toBe("This deployment is not in progress any more.");
  });
});

describe("the overview", () => {
  const links = { cluster: "/c", profile: (name) => `/p/${name}`, strategy: (name) => `/s/${name}`, deployment: (id) => `/d/${id}` };
  const labels = (deployment) => factsOf(deployment, { name: "x", links }).map(({ label }) => label);

  it("labels the time of the last change by the status", () => {
    expect(["pending", "deploying", "active", "superseded"].map(changedLabel)).toEqual([undefined, "Rollout started", "Became active", "Replaced"]);
  });

  it("has the facts, and a preset in place of its made-up repository and commit", () => {
    expect(labels(superseded)).toEqual(["Cluster", "Environment", "Repository", "Branch", "Commit", "Profile", "Strategy", "Deployed by", "Requested", "Replaced", "Replaced by", "Spec ref", "ID"]);
    const preset = { ...active, audit_history: [{ ...active.audit_history[0], triggering_repo: "preset:nightly" }] };
    expect(labels(preset)).toContain("Preset");
    expect(labels(preset)).not.toContain("Commit");
  });

  it("says that the runs cannot be read, and not while they are read", () => {
    const fact = (runs) => factsOf(active, { name: "x", links, runs }).find(({ label }) => label === "Workflow run");
    expect(fact(null).value).toBe("no data");
    expect(fact(undefined)).toBeUndefined();
  });

  it("says that one without manifests was never started, also after its cluster is gone", () => {
    expect(failureTitle({ status: "destroyed", spec_ref: null })).toBe("The deployment was not started");
    expect(failureTitle({ status: "failed", spec_ref: "s" })).toBe("The deployment failed");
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
    expect(stuckNote(deploying, { runs: {}, now }).text).toContain("Redeploy it when no other run is in progress.");
    const waiting = { cluster: { status: "active" }, runs: {}, now };
    expect(stuckNote(pending, waiting)).toEqual({ title: "This deployment is not starting", text: "Cancel it, then redeploy it." });
    expect(stuckNote(pending, { ...waiting, busy: {} })).toBeNull();
    expect(stuckNote(pending, { ...waiting, now: now - 100000 })).toBeNull();
    expect(stuckNote(pending, { ...waiting, runs: undefined })).toBeNull();
  });
});
