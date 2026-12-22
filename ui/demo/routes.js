/** The endpoints, each a pattern and a function of the world. `:name` is one part of the path. */
import { randomUUID } from "node:crypto";
import * as sample from "../src/gallery/sample.js";
import { iso } from "./world.js";

const HOUR = 3600000;
const MIB = 1024 ** 2;

export class ApiError extends Error {
  constructor(status, detail) {
    super(typeof detail === "string" ? detail : "Invalid request");
    Object.assign(this, { status, detail });
  }
}
const invalid = (field, msg) => new ApiError(422, [{ type: "value_error", loc: ["body", field], msg }]);

// ---- clusters ----

const HIDDEN = ["destroyed", "zombie", "unmanaged"];

function clusterOf(world, idOrSlug) {
  const { clusters } = world;
  const found =
    clusters.find((row) => row.id === idOrSlug) ||
    clusters.find((row) => row.slug === idOrSlug && !HIDDEN.includes(row.status)) ||
    clusters.find((row) => row.slug === idOrSlug);
  if (!found) throw new ApiError(404, idOrSlug);
  return found;
}

function podsOf(world, cluster) {
  if (["new", "provisioning"].includes(cluster.status)) throw new ApiError(404, `cluster ${cluster.id} has no kubeconfig yet`);
  if (HIDDEN.includes(cluster.status)) throw new ApiError(502, "the cluster does not answer");
  return cluster.slug === "dev-stack" ? world.pods : world.pods.filter((pod) => pod.status === "Running");
}

function podOf(world, { id, ns, pod: name }) {
  const pod = podsOf(world, clusterOf(world, id)).find((row) => row.namespace === ns && row.name === name);
  if (!pod) throw new ApiError(404, `pod '${name}' not found in namespace '${ns}'`);
  return pod;
}

const POD_EXTRAS = {
  annotations: { "seedpod.io/deployment": "4c1e9a77" },
  volumes: [
    { name: "config", configMap: { name: "app-config" } },
    { name: "tls", secret: { secretName: "api-tls" } },
    { name: "cache", emptyDir: {} },
  ],
};

// The crashing pod, as the server would send it: the phase is "Running", and the container says what is wrong.
function crashingPod(world, pod) {
  const app = { ...world.podDetail.containers[0], name: "worker", image: "ghcr.io/exampleco/worker:2.14.0", ports: [] };
  return {
    ...world.podDetail,
    ...POD_EXTRAS,
    ...{ name: pod.name, namespace: pod.namespace, status: "Running", node: pod.node, ip: pod.ip, labels: { app: "worker" } },
    conditions: [
      { type: "Initialized", status: "True" },
      { type: "Ready", status: "False", reason: "ContainersNotReady", message: "containers with unready status: [worker]" },
    ],
    initContainers: [
      {
        ...{ name: "migrate", image: "ghcr.io/exampleco/worker:2.14.0", ready: true, restarts: 0, ports: [], env: [] },
        state: { terminated: { reason: "Completed", exitCode: 0 } },
      },
    ],
    containers: [
      {
        ...{ ...app, ready: false, restarts: pod.restarts },
        state: { waiting: { reason: "CrashLoopBackOff", message: "back-off 5m0s restarting failed container=worker" } },
      },
    ],
  };
}

function podDetail(world, pod) {
  if (pod.name === world.podDetail.name) return { ...world.podDetail, ...POD_EXTRAS };
  if (pod.status === "CrashLoopBackOff") return crashingPod(world, pod);
  const crashed = pod.status !== "Running";
  const name = pod.name.split("-")[0];
  return {
    ...world.podDetail,
    ...{ name: pod.name, namespace: pod.namespace, status: pod.status, node: pod.node, ip: pod.ip, labels: { app: name } },
    conditions: world.podDetail.conditions.map((condition) => ({ ...condition, status: crashed ? "False" : "True" })),
    containers: [
      {
        ...{ name, image: pod.image, ready: !crashed, restarts: pod.restarts, ports: [] },
        state: crashed ? { waiting: { reason: pod.status } } : { running: { startedAt: pod.created } },
        env: [{ name: "LOG_LEVEL", value: "info" }],
      },
    ],
  };
}

function logsOf(world, params, query) {
  const detail = podDetail(world, podOf(world, params));
  const container = query.get("container") || detail.containers[0].name;
  const found = [...detail.initContainers, ...detail.containers].find((row) => row.name === container);
  if (!found) throw new ApiError(400, `container ${container} is not valid for pod ${detail.name}`);
  if (query.get("previous") === "true" && !found.restarts) {
    throw new ApiError(400, "kubectl.get_pod_logs: exited 1"); // the server keeps kubectl's own words to itself
  }
  const tail = Number(query.get("tail_lines")) || 100;
  const lines = Array.from({ length: Math.max(1, Math.ceil(tail / 100)) }, () => sample.logs.split("\n")).flat();
  return lines
    .slice(-tail)
    .map((line, i, all) => `${iso(Date.now() - (all.length - i) * 7000)} ${line.slice(line.indexOf(" ") + 1)}`)
    .join("\n");
}

function extend(world, id, { ttl_hours }) {
  const row = clusterOf(world, id);
  if (!(ttl_hours > 0)) throw invalid("ttl_hours", "Input should be greater than 0");
  if (!row.expires_at) throw new ApiError(400, `cluster ${row.id} has no TTL to extend`);
  if (row.environment === "production") throw new ApiError(400, `cluster ${row.id} is a production cluster and cannot be extended`);
  if (!["active", "provisioning"].includes(row.status)) {
    throw new ApiError(400, `cluster ${row.id} is in status '${row.status}' and cannot be extended`);
  }
  row.expires_at = iso(Math.max(Date.parse(row.expires_at), Date.now()) + ttl_hours * HOUR);
  return { cluster_id: row.id, status: row.status, expires_at: row.expires_at }; // no event, as in the server
}

function destroyCluster(world, id, query) {
  const row = clusterOf(world, id);
  const force = query.get("force") === "true";
  if (HIDDEN.includes(row.status) || row.status === "destroying") {
    throw new ApiError(409, `cluster ${row.id}: DestroyRequested is not legal in state ${row.status}`);
  }
  if (row.origin === "discovered" && !force) throw new ApiError(409, `cluster ${row.id} is discovered: destroy needs force`);
  if (row.environment === "production" && !force) throw new ApiError(400, `cluster ${row.id} is a production cluster: destroy needs force`);
  if (query.get("snapshot_before_destroy") === "true") addSnapshot(world, row, `${row.slug}-before-destroy`, null, true);
  const destroy = () => {
    world.setStatus("cluster", row, "destroying", { event: "DestroyTimerFired", actor: "timer:destroy" });
    world.later(() => world.setStatus("cluster", row, "destroyed", { event: "DestroySucceeded", reason: "Destroyed" }));
  };
  const scheduled = { event: "DestroyRequested", actor: "api:demo", reason: "Destroy requested" };
  world.setStatus("cluster", row, "destroy-scheduled", scheduled); // the server waits a moment before it starts
  world.later(destroy);
  return { cluster_id: row.id, status: row.status, message: "cluster destruction initiated" };
}

function rehabilitate(world, id) {
  const row = clusterOf(world, id);
  if (!["destroyed", "destroy-failed", "zombie", "failed"].includes(row.status)) {
    throw new ApiError(409, `cluster ${row.id}: Rehabilitate is not legal in state ${row.status}`);
  }
  if (row.expires_at) row.expires_at = iso(Math.max(Date.parse(row.expires_at), Date.now() + HOUR)); // DR-0065
  world.setStatus("cluster", row, "active", { event: "Rehabilitated", actor: "api:demo", reason: "Rehabilitated", failure_reason: null });
  return { cluster_id: row.id, status: row.status };
}

const forCluster = ({ audit_history, spec_ref, updated_at, ...row }) => row;

// ---- snapshots ----

function addSnapshot(world, cluster, name, description, is_auto = false) {
  const row = {
    ...world.snapshots[0],
    ...{ id: `s${world.snapshots.length + 1}`, name, description, is_auto, branch: cluster.branch, created_by: "demo" },
    ...{ source_cluster_id: cluster.id, source_cluster_slug: cluster.slug, created_at: iso(Date.now()) },
    deployment_profile: cluster.provider_config.deployment_profile,
  };
  world.snapshots.unshift(row);
  return row;
}

function createSnapshot(world, { cluster_id, name, description = null }) {
  const cluster = clusterOf(world, cluster_id);
  if (cluster.status !== "active") {
    throw new ApiError(400, `cannot snapshot cluster in '${cluster.status}' state; cluster must be active`);
  }
  return addSnapshot(world, cluster, name, description);
}

const restoreHistory = (world, id) =>
  clusterOf(world, id).slug !== "dev-stack"
    ? []
    : [
        {
          ...{ id: "1177", snapshot_name: "dev-seed", snapshot_id: "s2", snapshot_branch: "main", status: "succeeded" },
          ...{ services_completed: 1, services_total: 1, initiated_by: "api:demo", started_at: iso(Date.now() - 26 * HOUR) },
        },
      ];

// ---- instances ----

const size = (name, vcpu, memory_mb, disk_gb, hourly_price) => ({ name, vcpu, memory_mb, disk_gb, hourly_price });
const template = (name, provider, region, environment, description, sizes) => ({
  ...{ name, provider, region, environment, description, sizes },
  ...{ lease_seconds: 8 * 3600, max_lifetime_seconds: 24 * 3600, secrets: [] },
});
const TEMPLATES = [
  template("build-worker", "tart", null, null, "Builds and tests.", [
    size("small", 2, 4096, 40, 0.036),
    size("medium", 4, 8192, 80, 0.071),
    size("large", 4, 16384, 80, 0.143),
    size("xlarge", 8, 32768, 160, null),
  ]),
  template("exampleco-dev", "tart", null, "exampleco-dev", "The tools of the exampleco project.", [size("medium", 4, 8192, 80, 0.071)]),
  template("small-cloud", "digitalocean", "ams3", null, "A small machine in the cloud.", [size("small", 2, 4096, 80, 0.036)]),
];
const ENVIRONMENTS = [
  { name: "ephemeral", key_class: "NONPROD" },
  { name: "staging", key_class: "NONPROD" },
  { name: "production", key_class: "PROD" },
  { name: "exampleco-dev", key_class: "NONPROD" },
];

function instanceOf(world, idOrSlug) {
  const found = world.instances.find((row) => row.id === idOrSlug) || world.instances.find((row) => row.slug === idOrSlug);
  if (!found) throw new ApiError(404, `instance '${idOrSlug}' not found`);
  return found;
}

function createInstance(world, body) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(body.slug || "")) throw invalid("slug", "String should match pattern '^[a-z0-9]+(-[a-z0-9]+)*$'");
  if (!/^(ssh|ecdsa)-\S+ \S+/.test(body.ssh_public_key || "")) throw invalid("ssh_public_key", "Value error, not one OpenSSH public key");
  const from = TEMPLATES.find((row) => row.name === body.template);
  if (!from) throw new ApiError(422, `unknown template '${body.template}'`);
  const chosen = from.sizes.find((row) => row.name === body.size);
  if (!chosen) throw new ApiError(422, `template '${from.name}' has no size '${body.size}'`);
  if (chosen.hourly_price === null) throw new ApiError(422, `size '${chosen.name}' has no hourly price`);
  const lease = body.lease_seconds || from.lease_seconds;
  if (lease > from.max_lifetime_seconds) throw new ApiError(422, `lease_seconds must be at most ${from.max_lifetime_seconds}`);
  if (from.environment && body.environment !== from.environment) {
    throw new ApiError(422, `template '${from.name}' is for environment '${from.environment}'`);
  }
  if (world.instances.some((row) => row.slug === body.slug)) {
    throw new ApiError(409, `slug '${body.slug}' is taken (a slug is never reused)`);
  }
  const now = Date.now();
  const row = {
    ...world.instances[0],
    ...{ id: `new-${now}-${world.instances.length}`, slug: body.slug, provider: from.provider, environment: body.environment },
    ...{ template: from.name, size: chosen.name, vcpu: chosen.vcpu, memory_mb: chosen.memory_mb, hourly_price: chosen.hourly_price },
    ...{ status: "", address: null, login: null, lease_seconds: lease, failure_reason: null, destroyed_at: null },
    ...{ created_at: iso(now), expires_at: iso(now + lease * 1000), hard_expires_at: iso(now + from.max_lifetime_seconds * 1000) },
    secrets: body.secrets || [],
  };
  world.instances.push(row);
  world.setStatus("instance", row, "provisioning", { event: "InstanceCreateRequested", actor: "api:demo" });
  world.later(() => {
    if (row.status !== "provisioning") return;
    const address = `100.64.0.${20 + world.instances.length}`;
    const login = { user: "agent", address, command: `ssh agent@${address}`, tailnet_host: null };
    world.setStatus("instance", row, "active", { event: "InstanceProvisioned", reason: "Provisioning finished", address, login });
  });
  return row;
}

function renew(world, id) {
  const row = instanceOf(world, id);
  if (row.status !== "active") throw new ApiError(409, `instance ${row.id}: InstanceRenewRequested is not legal in state ${row.status}`);
  const next = Math.min(Date.now() + row.lease_seconds * 1000, Date.parse(row.hard_expires_at));
  if (next <= Date.parse(row.expires_at)) {
    throw new ApiError(409, `instance ${row.id}: renewal would not extend the lease past ${row.expires_at}`);
  }
  world.setStatus("instance", row, "active", { event: "InstanceRenewRequested", actor: "api:demo", expires_at: iso(next) });
  return row;
}

function destroyInstance(world, id) {
  const row = instanceOf(world, id);
  if (["destroying", "destroyed"].includes(row.status)) {
    throw new ApiError(409, `instance ${row.id}: InstanceDestroyRequested is not legal in state ${row.status}`);
  }
  world.setStatus("instance", row, "destroying", { event: "InstanceDestroyRequested", actor: "api:demo" });
  world.later(() =>
    world.setStatus("instance", row, "destroyed", { event: "InstanceDestroySucceeded", login: null, destroyed_at: iso(Date.now()) }),
  );
  return row;
}

// ---- deployments ----

const HISTORY = ["superseded", "destroyed"];

// What `GET /api/deployments` sends of each one.
const summary = ({ deployment_id, cluster_id, environment, manifest_version, status, deployed_by, deployed_at }) => ({
  ...{ deployment_id, cluster_id, environment, manifest_version, status, deployed_by, deployed_at },
});

function listDeployments(world, query) {
  const [cluster, history] = [query.get("cluster_id"), query.get("show_history") === "true"];
  return world.deployments
    .filter((row) => (!cluster || row.cluster_id === cluster) && (history || !HISTORY.includes(row.status)))
    .sort((a, b) => Date.parse(b.deployed_at) - Date.parse(a.deployed_at))
    .map(summary);
}

function deploymentOf(world, id) {
  const row = world.deployments.find((item) => item.deployment_id === id);
  if (!row) throw new ApiError(404, id);
  return row;
}

function move(world, row, status, fields = {}) {
  const old = row.status;
  Object.assign(row, fields, { status, updated_at: iso(Date.now()) });
  world.emit("deployment_status_changed", { deployment_id: row.deployment_id, cluster_id: row.cluster_id, old_status: old, new_status: status });
}

const ACTIVE_RUNS = ["pending", "running", "blocked", "compensating"];
const activeRun = (world, clusterId) =>
  world.workflows.find((run) => run.cluster_id === clusterId && ACTIVE_RUNS.includes(run.status));

const jobEvent = (world, type, run) =>
  world.emit(type, { run_id: run.id, workflow: run.workflow, cluster_id: run.cluster_id });

/** A run that takes one step of the demo, unless it is ended first. */
function startRun(world, row, workflow, done) {
  const run = {
    ...{ id: randomUUID(), workflow, cluster_id: row.cluster_id, instance_id: null, deployment_id: row.deployment_id },
    ...{ status: "running", failed_step: null, error: null, undo_incomplete: false },
    ...{ created_at: iso(Date.now()), started_at: iso(Date.now()), finished_at: null },
  };
  world.workflows.unshift(run);
  jobEvent(world, "job_started", run);
  world.later(() => {
    if (run.status !== "running") return;
    Object.assign(run, { status: "succeeded", finished_at: iso(Date.now()) });
    done?.();
    jobEvent(world, "job_completed", run);
  });
}

/** A new deployment, pending. It is deployed only if its cluster is active, as in the server. */
function newDeployment(world, from, cluster_id) {
  const now = iso(Date.now());
  const row = {
    ...from,
    ...{ deployment_id: randomUUID(), cluster_id, status: "new", spec_ref: randomUUID(), deployed_by: "api:demo" },
    ...{ superseded_by: null, failure_reason: null, deployed_at: now, updated_at: now },
  };
  world.deployments.unshift(row);
  move(world, row, "pending");
  world.later(() => {
    if (row.status !== "pending" || clusterOf(world, cluster_id).status !== "active") return;
    const taken = activeRun(world, cluster_id);
    move(world, row, "deploying");
    // As in the server: with another run on the cluster none starts, and the deployment stays at deploying.
    if (!taken) startRun(world, row, "deploy-waves", () => row.status === "deploying" && move(world, row, "active"));
  });
  return row;
}

const answerFor = (row, status, message) => ({
  ...{ deployment_id: row.deployment_id, cluster_id: row.cluster_id, status, message },
  ...{ environment: row.environment, provider: null },
});

const redeployable = (world, id) => {
  const row = deploymentOf(world, id);
  if (!row.spec_ref) throw new ApiError(404, `deployment ${id} has no resolved manifest to redeploy`);
  return row;
};

function redeploy(world, id) {
  const from = redeployable(world, id);
  return answerFor(newDeployment(world, from, from.cluster_id), "queued", `redeployed from ${id}`);
}

function retrigger(world, id) {
  const from = redeployable(world, id);
  // No rule matches a preset's made-up repository: nothing is stored, and the ID belongs to nothing.
  if (from.audit_history[0].triggering_repo.startsWith("preset:")) {
    const nothing = { ...from, deployment_id: randomUUID(), cluster_id: null, environment: "none" };
    return { ...answerFor(nothing, "no_action", "No matching rules found"), new_deployment_id: nothing.deployment_id, original_deployment_id: id };
  }
  const row = newDeployment(world, from, from.cluster_id);
  return { ...answerFor(row, "queued", "Matched rule"), new_deployment_id: row.deployment_id, original_deployment_id: id };
}

function cancel(world, id) {
  const row = deploymentOf(world, id);
  if (!["pending", "deploying"].includes(row.status)) {
    throw new ApiError(409, `CancelRequested is not valid for DeploymentRecord in state '${row.status}' (actor='api:demo')`);
  }
  const rolling = row.status === "deploying";
  move(world, row, "cancelled");
  if (rolling) {
    const run = activeRun(world, row.cluster_id); // whose ever it is, as in the server
    if (run) {
      Object.assign(run, { status: "cancelled", finished_at: iso(Date.now()) });
      jobEvent(world, "job_failed", run);
    }
    startRun(world, row, "deploy-rollback");
  }
  return { status: "cancelled", deployment_id: id };
}

// ---- metrics ----

const NO_FIGURES = { current: null, sampled_at: null, series: { t: [] } };

function figuresOf(row, entries) {
  const { current, sampled_at, series, nodes_total = 0, nodes_reporting = 0 } = entries.find(({ id }) => id === row.id) || NO_FIGURES;
  const { id, slug, name, status, environment, provider, node_count, template: from, vcpu, memory_mb } = row;
  const own = node_count === undefined ? { template: from, vcpu, memory_mb } : { name, node_count, nodes_total, nodes_reporting };
  return { id, slug, status, environment, provider, ...own, current, sampled_at, series };
}

function podFigures(pod, withSeries) {
  if (withSeries && pod.name === sample.podDetail.name) return sample.podMetrics.clusters[0].pods[0];
  const { cpu_millicores: cpu, memory_bytes: memory } = pod.current;
  const figures = sample.workload(pod.name, cpu, memory / MIB, withSeries);
  return { ...pod, ...figures, containers: [{ name: pod.name.split("-")[0], ...figures }] };
}

function metrics(world, query) {
  const { instances, clusters, ...head } = sample.metrics;
  const one = query.get("instance") || query.get("cluster");
  if (query.get("instance")) return { ...head, instances: [figuresOf(instanceOf(world, one), instances)] };
  if (!one) {
    return {
      ...head,
      instances: world.instances.filter((row) => row.status !== "destroyed").map((row) => figuresOf(row, instances)),
      clusters: world.clusters.filter((row) => !HIDDEN.includes(row.status)).map((row) => figuresOf(row, clusters)),
    };
  }
  const entry = figuresOf(clusterOf(world, one), clusters);
  const detail = sample.clusterMetrics.clusters[0];
  const [ns, pod] = [query.get("namespace"), query.get("pod")];
  const nodes = entry.current ? detail.nodes.slice(0, entry.node_count) : [];
  const pods = entry.current ? detail.pods.filter((row) => (!ns || row.namespace === ns) && (!pod || row.name === pod)) : [];
  return { ...head, instances: [], clusters: [{ ...entry, nodes, pods: pods.map((row) => podFigures(row, Boolean(pod))) }] };
}

// ---- the table ----

const ok = (body) => ({ body });
const found = (list, id, key = "id") => {
  const row = list.find((item) => String(item[key]) === id);
  if (!row) throw new ApiError(404, `${id} not found`);
  return ok(row);
};

const ROUTES = {
  "GET /api/clusters": (world, _, query) =>
    ok({
      clusters: world.clusters.filter((row) =>
        query.get("status") ? row.status === query.get("status") : query.get("show_destroyed") === "true" || !HIDDEN.includes(row.status),
      ),
    }),
  "GET /api/clusters/:id": (world, { id }) => ok(clusterOf(world, id)),
  "DELETE /api/clusters/:id": (world, { id }, query) => ok(destroyCluster(world, id, query)),
  "POST /api/clusters/:id/extend": (world, { id }, _, body) => ok(extend(world, id, body)),
  "POST /api/clusters/:id/rehabilitate": (world, { id }) => ok(rehabilitate(world, id)),
  "GET /api/clusters/:id/pods": (world, { id }) => ok({ pods: podsOf(world, clusterOf(world, id)) }),
  "GET /api/clusters/:id/pods/:ns/:pod": (world, params) => ok({ pod: podDetail(world, podOf(world, params)) }),
  "GET /api/clusters/:id/pods/:ns/:pod/logs": (world, params, query) => ok({ logs: logsOf(world, params, query) }),
  "GET /api/clusters/:id/events": (world, { id }, query) => {
    podsOf(world, clusterOf(world, id));
    const events = clusterOf(world, id).slug === "dev-stack" ? world.kubeEvents : [];
    return ok({ events: events.slice(0, Number(query.get("limit")) || 200) });
  },
  "GET /api/clusters/:id/deployments": (world, { id }) => {
    const cluster = clusterOf(world, id);
    const rows = world.deployments.filter((row) => row.cluster_id === cluster.id);
    return ok({ deployments: rows.map(forCluster) });
  },
  "GET /api/clusters/:id/audit": (world, { id }) => ok({ audit: world.auditOf(clusterOf(world, id).id) }),

  "GET /api/snapshots": (world) => ok({ snapshots: world.snapshots }),
  "POST /api/snapshots": (world, _, __, body) => ({ status: 201, body: createSnapshot(world, body) }),
  "GET /api/snapshots/clusters/:id/restore-history": (world, { id }) => 
    // As in the server, the name of a cluster finds nothing here: only its ID does.
    ok({ restore_history: world.clusters.some((row) => row.id === id) ? restoreHistory(world, id) : [] }),
  "GET /api/snapshots/:id": (world, { id }) => found(world.snapshots, id),

  "GET /api/instances": (world) => ok({ instances: world.instances }),
  "POST /api/instances": (world, _, __, body) => ({ status: 201, body: createInstance(world, body) }),
  "GET /api/instances/:id": (world, { id }) => ok(instanceOf(world, id)),
  "DELETE /api/instances/:id": (world, { id }) => ({ status: 202, body: destroyInstance(world, id) }),
  "POST /api/instances/:id/renew": (world, { id }) => ok(renew(world, id)),
  // Oldest first, and `created_at` where a cluster has `timestamp`.
  "GET /api/instances/:id/audit": (world, { id }) =>
    ok({ audit: world.auditOf(instanceOf(world, id).id).map(({ id: _, timestamp, ...row }) => ({ ...row, created_at: timestamp })).reverse() }),
  "GET /api/instance-templates": () => ok({ templates: TEMPLATES }),
  "GET /api/environments": () => ok({ environments: ENVIRONMENTS }),

  "GET /api/metrics": (world, _, query) => ok(world.fresh({ clusters: [], ...metrics(world, query) })),

  "GET /api/deployments": (world, _, query) => ok({ deployments: listDeployments(world, query) }),
  "GET /api/deployments/:id": (world, { id }) => ok(deploymentOf(world, id)),
  "POST /api/deployments/:id/redeploy": (world, { id }) => ok(redeploy(world, id)),
  "POST /api/deployments/:id/retrigger": (world, { id }) => ok(retrigger(world, id)),
  "POST /api/deployments/:id/cancel": (world, { id }) => ok(cancel(world, id)),

  // For the pages that are not rebuilt yet: enough to look at them.
  "GET /api/workflows": (world) => ok({ workflows: world.workflows }),
  "GET /api/timers": () => ok({ timers: [] }),
  "GET /api/secrets": (world, _, query) => ok({ secrets: world.secrets.filter((row) => row.environment === query.get("environment")) }),
  "GET /api/presets": (world) => ok({ presets: world.presets }),
  "GET /api/registry/profiles": () => ok({ profiles: sample.profiles }),
  "GET /api/registry/providers": () => ok({ providers: [{ name: "digitalocean", display_name: "DigitalOcean" }, { name: "tart", display_name: "Tart" }] }),
  "GET /api/keys": (world) => ok({ keys: world.keys }),
  "GET /api/keys/:id": (world, { id }) => found(world.keys, id),
  "GET /api/permissions": () => ok({ permissions: sample.permissions, categories: {} }),
  "GET /api/health/detailed": (world) => ok(world.fresh(sample.health)),
};

const COMPILED = Object.entries(ROUTES).map(([route, run]) => {
  const [method, path] = route.split(" ");
  return { method, pattern: new RegExp(`^${path.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), run };
});

export function answer(world, method, url, body) {
  for (const route of COMPILED) {
    const match = route.method === method && url.pathname.match(route.pattern);
    if (!match) continue;
    const params = Object.fromEntries(Object.entries(match.groups || {}).map(([name, value]) => [name, decodeURIComponent(value)]));
    return route.run(world, params, url.searchParams, body);
  }
  throw new ApiError(404, "Not Found");
}
