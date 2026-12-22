import { describe, expect, it } from "vitest";
import {
  containerStatus,
  containersOf,
  envRows,
  failures,
  isGone,
  logsPath,
  podEvents,
  podState,
  splitImage,
  volumeRows,
} from "./pod.js";

const running = { running: { startedAt: "2026-12-22T09:00:00+00:00" } };
const box = (name, state, more) => ({ name, state, ready: Boolean(state.running), restarts: 0, ...more });
const pod = (containers, more) => ({ status: "Running", containers, initContainers: [], conditions: [], ...more });

describe("container states", () => {
  it("names each state and gives it a mark", () => {
    expect(containerStatus(box("a", running))).toMatchObject({ tone: "ok", text: "Running" });
    expect(containerStatus({ state: running, ready: false })).toMatchObject({ tone: "warn", text: "Running, not ready" });
    expect(containerStatus({ state: { waiting: { reason: "PodInitializing" } } }).tone).toBe("busy");
    expect(containerStatus({ state: { waiting: { reason: "ImagePullBackOff" } } })).toMatchObject({ tone: "warn" });
    expect(containerStatus({ state: { waiting: { reason: "CreateContainerConfigError" } } }).tone).toBe("fail");
    expect(containerStatus({ state: { terminated: { reason: "Completed", exitCode: 0 } } })).toMatchObject({ tone: "ok", exit: 0 });
    expect(containerStatus({ state: { terminated: { reason: "OOMKilled", exitCode: 137 } } })).toMatchObject({ tone: "fail", exit: 137 });
    expect(containerStatus({ state: {} }).text).toBe("Not started");
  });

  it("lists init containers first", () => {
    const both = containersOf(pod([box("app", running)], { initContainers: [box("setup", running)] }));
    expect(both.map(({ name, init }) => [name, init])).toEqual([["setup", true], ["app", false]]);
  });
});

describe("failures", () => {
  it("has none for a healthy or a starting pod", () => {
    expect(failures(pod([box("a", running)]))).toEqual([]);
    expect(failures(pod([box("a", { waiting: { reason: "ContainerCreating" } })]))).toEqual([]);
    expect(failures(pod([box("a", { terminated: { exitCode: 0 } })]))).toEqual([]);
  });

  it("sends a container that waits after restarts to the previous log", () => {
    const [found] = failures(pod([box("worker", { waiting: { reason: "CrashLoopBackOff", message: "back-off" } }, { restarts: 14 })]));
    expect(found.title).toBe("Container worker: CrashLoopBackOff");
    expect(found.text).toBe("14 restarts. back-off");
    expect(found.logs).toEqual({ container: "worker", previous: true });
  });

  it("sends an ended one to its own log, and one that never ran to the events", () => {
    const ended = box("setup", { terminated: { reason: "Error", exitCode: 1 } });
    const [first] = failures(pod([], { initContainers: [ended] }));
    expect(first).toMatchObject({ title: "Init container setup: Error", text: "Exit code 1.", logs: { previous: false } });
    expect(failures(pod([box("a", { waiting: { reason: "ErrImagePull" } })]))[0].logs).toBeNull();
  });

  it("says why a pod is not placed", () => {
    const conditions = [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "0/3 nodes have room" }];
    expect(failures(pod([], { conditions, status: "Pending" }))[0].text).toBe("Unschedulable. 0/3 nodes have room");
  });

  it("lets the containers decide the state of the header", () => {
    expect(podState(undefined)).toEqual({});
    expect(podState(pod([box("a", running)]))).toEqual({ tone: "ok", state: "Running" });
    expect(podState(pod([box("a", running, { ready: false })]))).toEqual({ tone: "warn", state: "Not ready" });
    expect(podState(pod([box("a", { waiting: { reason: "CrashLoopBackOff" } })]))).toEqual({ tone: "warn", state: "CrashLoopBackOff" });
    expect(podState(pod([], { status: "Pending" }))).toEqual({ tone: "busy", state: "Pending" });
  });
});

describe("the rest", () => {
  it("shows a reference by its names, never a value", () => {
    const rows = envRows({
      env: [
        { name: "A", value: "1" },
        { name: "B", value: "", valueFrom: { secretKeyRef: { name: "db", key: "password" } } },
        { name: "C", value: "", valueFrom: { configMapKeyRef: { name: "app", key: "host" } } },
        { name: "D", value: "", valueFrom: { fieldRef: { fieldPath: "status.podIP" } } },
        { name: "E", value: "", valueFrom: { resourceFieldRef: { resource: "limits.memory" } } },
        { name: "F", value: "" },
      ],
    });
    expect(rows.map(({ source, value }) => [source, value])).toEqual([
      ["Literal", "1"],
      ["Secret", "db / password"],
      ["Config map", "app / host"],
      ["Field", "status.podIP"],
      ["Resource", "limits.memory"],
      ["Literal", "(empty)"],
    ]);
  });

  it("says what each volume is", () => {
    const rows = volumeRows([
      { name: "a", secret: { secretName: "tls" } },
      { name: "b", persistentVolumeClaim: { claimName: "data" } },
      { name: "c", emptyDir: {} },
      { name: "d", projected: { sources: [{ serviceAccountToken: {} }, { configMap: {} }] } },
      { name: "e", nfs: { server: "x" } },
    ]);
    expect(rows.map(({ type, source }) => [type, source])).toEqual([
      ["Secret", "tls"],
      ["Volume claim", "data"],
      ["Empty directory", ""],
      ["Projected", "serviceAccountToken, configMap"],
      ["nfs", ""],
    ]);
  });

  it("keeps the events of this pod", () => {
    const event = (involved_object_kind, involved_object_name) => ({ involved_object_kind, involved_object_name });
    expect(podEvents([event("Pod", "a-1"), event("Pod", "a-2"), event("Deployment", "a-1")], "a-1")).toHaveLength(1);
  });

  it("splits an image, names a gone pod and writes the log request", () => {
    expect(splitImage("ghcr.io/exampleco/api:1")).toEqual(["api:1", "ghcr.io/exampleco"]);
    expect(splitImage("redis:7")).toEqual(["redis:7", ""]);
    expect(isGone({ status: 404, message: "pod 'x' not found in namespace 'y'" })).toBe(true);
    expect(isGone({ status: 404, message: "c1" })).toBe(false);
    expect(logsPath("/p", { container: "a", previous: false, tail: 0 })).toBe("/p/logs?tail_lines=100&container=a");
    expect(logsPath("/p", { container: "a", previous: true, tail: 500 })).toBe("/p/logs?tail_lines=500&container=a&previous=true");
  });
});
