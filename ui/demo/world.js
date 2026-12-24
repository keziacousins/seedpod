/** The state behind one key: the gallery's made-up data, moved so that its "now" is the present. */
import * as sample from "../src/gallery/sample.js";
import { seed as config } from "./config.js";
import { seedCosts } from "./costs.js";
import { seed as health } from "./health.js";
import { seed as keys } from "./keys.js";
import { seed as presets } from "./presets.js";
import { seed as secrets } from "./secrets.js";
import { seed as snapshots } from "./snapshots.js";
import { seed as workflows } from "./workflows.js";

const SAMPLE_NOW = Date.parse(sample.NOW);
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const DEFAULT_STEP_MS = 1500;
const HOUR = 3600000;

export const iso = (ms) => new Date(ms).toISOString().replace("Z", "+00:00");

/** A copy with every time in it moved by `ms`: ISO strings, and the `t` column of a series, which is in seconds. */
export function moved(value, ms) {
  if (typeof value === "string") return ISO.test(value) ? iso(Date.parse(value) + ms) : value;
  if (Array.isArray(value)) return value.map((item) => moved(item, ms));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === "t" && Array.isArray(item) ? item.map((seconds) => seconds + ms / 1000) : moved(item, ms),
    ]),
  );
}

/**
 * States the gallery's data does not have. They are only here, so that the counts of the Fleet tests stay as they are.
 */
function moreDeployments(deployments) {
  const like = (id, from, status, minutes, more) => {
    const base = deployments.find((row) => row.deployment_id === from);
    const when = iso(SAMPLE_NOW - minutes * 60000);
    return { ...base, deployment_id: id, status, spec_ref: `spec-${id}`, deployed_at: when, updated_at: when, ...more };
  };
  const rejected = "manifest resolution failed: no image found for service worker";
  return [
    like("a8d41f07-5c2e-4b8a-9f31-0c6e2d7a9b15", "90cc12de", "deploying", 2),
    like("c3b7e920", "90cc12de", "failed", 300, {
      failure_reason: "deploy.await_wave: deployment api was not ready after 300 seconds",
    }),
    like("e91a5c3d", "61ab30c4", "rejected", 500, { spec_ref: null, resolved_images: {}, audit_history: [], failure_reason: rejected }),
    like("b05f7d18", "61ab30c4", "cancelled", 700),
    like("d4e8a612", "2f60d1b8", "destroyed", 3000, {
      ...{ cluster_id: "0ab7741e", failure_reason: null, deployed_by: "api:demo" },
      audit_history: [{ ...deployments.find((row) => row.deployment_id === "2f60d1b8").audit_history[0], triggering_repo: "preset:nightly" }],
    }),
  ];
}

const matches = (pattern, method, path) => {
  const [verb, route] = pattern.includes(" ") ? pattern.split(" ") : [method, pattern];
  return verb === method && (route.endsWith("*") ? path.startsWith(route.slice(0, -1)) : path === route);
};

export function createWorld() {
  const shift = Date.now() - SAMPLE_NOW;
  const data = moved(
    {
      clusters: sample.clusters,
      instances: sample.instances,
      deployments: [...sample.deployments, ...moreDeployments(sample.deployments)],
      ...workflows(),
      ...snapshots(),
      ...secrets(),
      ...presets(),
      ...config(),
      ...health(),
      ...keys(),
      podDetail: sample.podDetail,
      kubeEvents: sample.kubeEvents,
      pods: sample.pods,
      audit: sample.audit,
    },
    shift,
  );

  seedCosts(data);

  const audits = new Map(); // id -> newest first, as the cluster endpoint sends them
  for (const cluster of data.clusters) audits.set(cluster.id, [...data.audit]);
  for (const instance of data.instances) {
    const failed = instance.status === "failed";
    audits.set(instance.id, [
      {
        id: 2,
        from_state: "provisioning",
        to_state: instance.status,
        event: failed ? "InstanceProvisionFailed" : "InstanceProvisioned",
        actor: "engine",
        reason: instance.failure_reason || "Provisioning finished",
        timestamp: iso(Date.parse(instance.created_at) + 4 * 60000),
      },
      { id: 1, from_state: "new", to_state: "provisioning", event: "InstanceCreateRequested", actor: "api:build-bot", reason: null, timestamp: instance.created_at },
    ]);
  }

  const faults = { fail: {}, delay: {} };
  let stepMs = DEFAULT_STEP_MS;

  const world = {
    ...data,
    streams: new Set(),
    streamDown: false,
    logs: new Map(), // the logs that have been followed, a list of lines each
    followers: new Set(), // the connections that follow one now
    followed: [], // the query of every follow there has been
    permissions: ["*"], // of this world's key

    /** Sample data that is asked for again and again, such as the metrics, with its times moved to this moment. */
    fresh: (value) => moved(value, Date.now() - SAMPLE_NOW),

    write: (res, type, payload) =>
      res.write(`data: ${JSON.stringify({ type, data: payload, timestamp: iso(Date.now()) })}\n\n`),
    frame: (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`),
    /**
     * What the followed logs do. `lines` are written and `missed` are written while nobody listens (texts; the time is
     * added). `skip` says that so many were skipped. `end` ends the follows with that reason, and `drop` without one.
     */
    log({ lines = [], missed = [], skip, end, drop }) {
      const stamp = (text) => `${new Date().toISOString().replace("Z", "000001Z")} ${text}`;
      const [sent, unsent] = [lines.map(stamp), missed.map(stamp)];
      for (const stored of world.logs.values()) stored.push(...unsent, ...sent);
      for (const { res } of world.followers) {
        if (skip) world.frame(res, { type: "skipped", count: skip });
        if (sent.length) world.frame(res, { type: "lines", lines: sent });
        if (end) world.frame(res, { type: "ended", reason: end });
        if (end || drop) res.end();
      }
    },
    emit(type, payload) {
      for (const res of world.streams) world.write(res, type, payload);
    },

    /** `kind` is "cluster" or "instance". A move to another state is recorded and sent as the server does it. */
    setStatus(kind, row, status, { event, actor = "engine", reason = null, ...fields } = {}) {
      const old = row.status;
      Object.assign(row, fields, { status, updated_at: iso(Date.now()) });
      const list = audits.get(row.id) || [];
      list.unshift({ id: list.length + 1, from_state: old, to_state: status, event, actor, reason, timestamp: iso(Date.now()) });
      audits.set(row.id, list);
      world.emit(`${kind}_state_changed`, { [`${kind}_id`]: row.id, old_status: old, new_status: status });
    },
    auditOf: (id) => audits.get(id) || [],
    /** What the engine does next, after a moment. */
    later: (run) => setTimeout(run, stepMs),

    faultsFor(method, path) {
      const find = (rules) => Object.entries(rules).find(([pattern, rule]) => rule && matches(pattern, method, path))?.[1];
      const fail = find(faults.fail);
      return { delay: find(faults.delay), fail: fail && { status: 500, detail: "Made to fail", ...(typeof fail === "number" ? { status: fail } : fail) } };
    },

    /**
     * `POST /demo/control`. Every part is optional.
     *
     * - `fail`: `{"/api/metrics": 403}` or `{"DELETE /api/clusters/*": {status, detail}}`. `null` ends it.
     * - `delay`: `{"/api/clusters": 2000}`, in ms.
     * - `stream`: "drop" closes the event stream once, and the browser opens it again by itself; "down" also refuses new
     *   ones, until "up".
     * - `permissions`: what the key of this world holds. Only the event stream looks at them.
     * - `send`: `{type, data}`, one event on the stream.
     * - `change`: `{clusters: {"dev-stack": {...}}, instances: {...}}`, by slug, without an event.
     * - `replace`: `{"api-old": "api-new"}`, pods that a restart from outside Seedpod replaced. It sends no event.
     * - `many`: so many more instances, to make the list scroll.
     * - `stepMs`: how long provisioning and destroying take.
     * - `log`: what the followed logs do, see `log` above. To make a follow fail, use `fail` with its path.
     */
    control({ fail, delay, stream, send, permissions, change = {}, replace = {}, many = 0, stepMs: step, log }) {
      if (permissions) world.permissions = permissions;
      Object.assign(faults.fail, fail);
      Object.assign(faults.delay, delay);
      if (step !== undefined) stepMs = step;
      world.pods = world.pods.map((pod) => (replace[pod.name] ? { ...pod, name: replace[pod.name] } : pod));
      for (const kind of ["clusters", "instances"]) {
        for (const [slug, fields] of Object.entries(change[kind] || {})) {
          Object.assign(world[kind].find((row) => row.slug === slug), fields);
        }
      }
      for (let i = 1; i <= many; i += 1) {
        const n = String(i).padStart(3, "0");
        world.instances.push({ ...world.instances[0], id: `many-${n}`, slug: `extra-${n}`, expires_at: iso(Date.now() + (i + 2) * HOUR) });
      }
      if (stream) world.streamDown = stream === "down";
      if (stream === "drop" || stream === "down") for (const res of world.streams) res.end();
      if (send) world.emit(send.type, send.data);
      if (log) world.log(log);
    },
  };
  return world;
}
