/**
 * Made-up data for the gallery: the same names and figures as the reference screens.
 *
 * The first part has the shape the API sends (see `seedpod/api/routers`), field for field. The second part, `lists`,
 * is the same data as rows, columns and groups for `DataTable`, for the list behind a panel as well as for a list.
 */
import { stateOf } from "../kit/state.js";
import { NO_DATA, formatBytes, formatMillicores, formatPercent, PRESSURE_LIMITS } from "../lib/metrics.js";
import { formatDuration, formatRemaining, parseUTC } from "../lib/time-utils.js";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

export const NOW = "2026-12-22T09:25:00+00:00";
const NOW_MS = Date.parse(NOW);

const MINUTE = 1;
const HOUR = 60;
const DAY = 24 * HOUR;
/** An API timestamp, so many minutes from now. Negative is in the past. */
const at = (minutes) => new Date(NOW_MS + minutes * 60000).toISOString().replace("Z", "+00:00");
export const ago = (iso) => (iso ? `${formatDuration((NOW_MS - parseUTC(iso)) / 1000).split(" ")[0]} ago` : "Never");
export const left = (iso) => (iso ? formatRemaining(iso, NOW_MS) : "Never");
const minutesLeft = (iso) => (iso ? (parseUTC(iso) - NOW_MS) / 60000 : Infinity);

// ---------------------------------------------------------------------------------------------------------------------
// GET /api/clusters, GET /api/instances
// ---------------------------------------------------------------------------------------------------------------------

const cluster = (id, slug, status, more) => ({
  id,
  slug,
  name: slug,
  origin: "managed",
  environment: "ephemeral",
  repository: "exampleco/web",
  branch: "main",
  status,
  provider: "digitalocean",
  provider_config: { region: "ams3", deployment_profile: "exampleco-web-2" },
  node_count: 1,
  public_ip: null,
  dns_hostname: null,
  hostname: null,
  hostname_source: null,
  cluster_url: null,
  cost_per_hour: 0.071,
  total_cost: 0.36,
  failure_reason: null,
  last_reconciled_at: at(-MINUTE),
  reconciliation_stale: false,
  last_healthy_at: null,
  health_stale: false,
  created_at: at(-2 * DAY),
  updated_at: at(-5 * HOUR),
  expires_at: null,
  ...more,
});
const reachable = (hostname, public_ip) => ({
  hostname,
  dns_hostname: hostname,
  hostname_source: "dns_record",
  cluster_url: `https://${hostname}`,
  public_ip,
  last_healthy_at: at(-1 / 3),
});

export const clusters = [
  cluster("c7e1f0a2", "dev-stack", "active", {
    ...reachable("dev.exampleco.test", "203.0.113.10"),
    repository: "exampleco/stack",
    provider_config: { region: "ams3", deployment_profile: "exampleco-stack" },
    node_count: 3,
    expires_at: at(399),
  }),
  cluster("3b9d2c44", "staging", "active", {
    ...reachable("staging.exampleco.test", "203.0.113.11"),
    environment: "staging",
    repository: "exampleco/stack",
    branch: "release",
    provider_config: { region: "ams3", deployment_profile: "exampleco-stack" },
    node_count: 3,
  }),
  cluster("f04a6b18", "web-preview", "destroy-scheduled", {
    ...reachable("pr-214.exampleco.test", "203.0.113.14"),
    branch: "feat/search",
    expires_at: at(42),
  }),
  cluster("91ce07d3", "orders-preview", "provisioning", {
    branch: "fix/orders",
    public_ip: "203.0.113.20",
    created_at: at(-2),
    expires_at: at(8 * HOUR),
  }),
  cluster("0ab7741e", "pr-209", "destroyed", { branch: "feat/cart" }),
];

const instance = (id, slug, status, vcpu, memory_mb, more) => ({
  id,
  slug,
  provider: "tart",
  environment: "ephemeral",
  template: "build-worker",
  size: { 4096: "small", 8192: "medium", 16384: "large" }[memory_mb],
  status,
  address: null,
  owner_key_id: 10,
  lease_seconds: 8 * 3600,
  expires_at: at(8 * HOUR),
  hard_expires_at: at(23 * HOUR + 20),
  hourly_price: { 4096: 0.036, 8192: 0.071, 16384: 0.143 }[memory_mb],
  vcpu,
  memory_mb,
  failure_reason: null,
  created_at: at(-5 * HOUR),
  updated_at: at(-5 * HOUR),
  destroyed_at: null,
  secrets: [],
  secrets_dir: "/run/seedpod/secrets",
  login: more.address
    ? { user: "agent", address: more.address, command: `ssh agent@${more.address}`, tailnet_host: null }
    : null,
  ...more,
});

export const instances = [
  instance("5d20b7c1", "build-1", "active", 4, 8192, { address: "100.64.0.11", expires_at: at(302) }),
  instance("8e93f1a6", "build-2", "active", 4, 8192, { address: "100.64.0.12", expires_at: at(390) }),
  instance("b2c84d05", "data-dev", "active", 4, 16384, { address: "100.64.0.14", expires_at: at(708) }),
  instance("e61f3a97", "scratch", "failed", 2, 4096, {
    failure_reason: "SSH did not answer on 192.168.64.23 within 420 seconds.",
    created_at: at(-HOUR),
    expires_at: null,
    hard_expires_at: null,
  }),
];

/** GET /api/clusters/{id}/audit */
export const audit = [
  { id: 2, from_state: "provisioning", to_state: "active", event: "ProvisionSucceeded", actor: "engine", reason: "Provisioning finished", timestamp: at(-5 * HOUR) },
  { id: 1, from_state: "new", to_state: "provisioning", event: "ProvisionRequested", actor: "build-bot", reason: "Created", timestamp: at(-5 * HOUR - 4) },
];

// ---------------------------------------------------------------------------------------------------------------------
// GET /api/metrics
// ---------------------------------------------------------------------------------------------------------------------

const INTERVAL = 15;
const WINDOW = 3600;
const TIMES = Array.from({ length: WINDOW / INTERVAL + 1 }, (_, i) => NOW_MS / 1000 - WINDOW + i * INTERVAL);

/** An hour that wanders around `base` and ends on it. The same `seed` always gives the same line. */
function hour(seed, base) {
  if (base === null) return TIMES.map(() => null);
  let state = 7;
  for (const char of seed) state = (Math.imul(state, 31) + char.charCodeAt(0)) >>> 0;
  let drift = 0;
  const values = TIMES.map(() => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    drift = drift * 0.93 + (state / 2 ** 32 - 0.5) * Math.min(6, base * 0.12);
    return Math.max(0, base + drift);
  });
  values[values.length - 1] = base;
  return values;
}

function seriesOf(seed, figures) {
  if (!figures) return { t: [] };
  const columns = Object.entries(figures).map(([field, value]) => [field, hour(seed + field, value)]);
  return { t: TIMES, ...Object.fromEntries(columns) };
}

function machine(seed, ramGib, cpu, memory, swap, pressure) {
  if (cpu === null) return { current: null, sampled_at: null, series: { t: [] } };
  const part = (percent, total) => Math.round((percent / 100) * total);
  const percents = { cpu_percent: cpu, memory_percent: memory, swap_percent: swap, pressure_percent: pressure };
  const load1 = cpu / 25;
  return {
    current: {
      ...percents,
      load1,
      memory_used_bytes: part(memory, ramGib * GIB),
      memory_total_bytes: ramGib * GIB,
      swap_used_bytes: part(swap, 4 * GIB),
      swap_total_bytes: 4 * GIB,
      disk_percent: 44,
      disk_used_bytes: part(44, 160 * GIB),
      disk_total_bytes: 160 * GIB,
    },
    sampled_at: at(-0.1),
    series: seriesOf(seed, { ...percents, load1, disk_percent: 44 }),
  };
}

/** The figures of a pod or a container. The demo API makes its own with it. */
export function workload(seed, cpu_millicores, memoryMib, withSeries) {
  const current = { cpu_millicores, memory_bytes: memoryMib * MIB, swap_bytes: 0 };
  return { current, sampled_at: at(-0.1), ...(withSeries && { series: seriesOf(seed, current) }) };
}

const answer = (more) => ({
  now: NOW,
  collecting: true,
  interval_seconds: INTERVAL,
  window_seconds: WINDOW,
  instances: [],
  clusters: [],
  ...more,
});

const FIGURES = {
  "dev-stack": [48, 35, 58, 3, 2],
  staging: [48, 53, 67, 3, 7],
  "web-preview": [8, 71, 91, 12, 18],
  "orders-preview": [8, null],
  "build-1": [8, 22, 40, 0, 0],
  "build-2": [8, 64, 68, 10, 8],
  "data-dev": [16, 9, 31, 0, 0],
  scratch: [4, null],
};

const clusterEntry = (row) => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  status: row.status,
  environment: row.environment,
  provider: row.provider,
  node_count: row.node_count,
  nodes_total: row.node_count,
  nodes_reporting: FIGURES[row.slug][1] === null ? 0 : row.node_count,
  ...machine(row.slug, ...FIGURES[row.slug]),
});

/** GET /api/metrics: the whole fleet. Destroyed ones are not in it. */
export const metrics = answer({
  instances: instances.map((row) => ({
    id: row.id,
    slug: row.slug,
    status: row.status,
    environment: row.environment,
    provider: row.provider,
    template: row.template,
    vcpu: row.vcpu,
    memory_mb: row.memory_mb,
    ...machine(row.slug, ...FIGURES[row.slug]),
  })),
  clusters: clusters.filter((row) => row.status !== "destroyed").map(clusterEntry),
});

// ---------------------------------------------------------------------------------------------------------------------
// Pods of dev-stack: GET /api/clusters/{id}/pods, .../pods/{namespace}/{pod}, .../logs, .../events
// ---------------------------------------------------------------------------------------------------------------------

const POD_ROWS = [
  ["api-6d9f7c8b5-x2k4q", "default", "Running", "2/2", 0, 118, 410, "worker-1", "api:2.14.0"],
  ["web-5b7d4c6f9-9zqtl", "default", "Running", "1/1", 0, 24, 96, "worker-2", "web:2.14.0"],
  ["worker-7f58d9cbb-bcd7p", "default", "CrashLoopBackOff", "0/1", 14, 6, 212, "worker-2", "worker:2.14.0"],
  ["scheduler-66c9f7d5b-4hv2m", "default", "Running", "1/1", 1, 9, 140, "worker-1", "worker:2.14.0"],
  ["keycloak-0", "auth", "Running", "1/1", 0, 61, 702, "worker-1", "keycloak:26.0"],
  ["postgres-0", "data", "Running", "1/1", 0, 88, 1240, "cp-1", "postgres:17"],
  ["redis-0", "data", "Running", "1/1", 0, 7, 38, "cp-1", "redis:7.4"],
  ["object-store-0", "data", "Running", "1/1", 0, 12, 184, "worker-2", "silo:1.6"],
  ["tailscale-k8t2w", "network", "Running", "1/1", 0, 4, 44, "cp-1", "tailscale:1.80"],
  ["traefik-7d5f6b474-lp9xs", "kube-system", "Running", "1/1", 0, 16, 82, "cp-1", "traefik:3.3"],
  ["coredns-ccb96694c-6r4nd", "kube-system", "Running", "1/1", 0, 5, 28, "cp-1", "coredns:1.12"],
];

// CPU request and limit in millicores, memory request and limit in MiB. As in a real cluster, some are not set.
const RESOURCES = {
  api: [100, 500, 256, 512],
  sidecar: [50, 200, 64, 128],
  web: [50, 200, 64, 256],
  worker: [100, 500, 256, 512],
  scheduler: [100, null, 128, 256],
  keycloak: [500, 1000, 512, 896],
  postgres: [250, null, 1024, null],
  redis: [50, 200, 32, 128],
  object: [100, null, 128, 512],
  tailscale: [50, 200, 64, 128],
  traefik: [null, null, null, null],
  coredns: [100, null, 70, 170],
};
const asResources = ([cpu, cpuMost, memory, memoryMost]) => {
  const bytes = (mib) => (mib === null ? null : mib * MIB);
  return {
    requests: { cpu_millicores: cpu, memory_bytes: bytes(memory) },
    limits: { cpu_millicores: cpuMost, memory_bytes: bytes(memoryMost) },
  };
};
const API_POD = RESOURCES.api.map((amount, i) => amount + RESOURCES.sidecar[i]);
/** The `requests` and `limits` of a pod or a container, by its name. */
export const resourcesOf = (podName) => {
  const name = podName.split("-")[0];
  return asResources(name === "api" ? API_POD : RESOURCES[name] || RESOURCES.traefik);
};
const ALLOCATABLE = { cpu_millicores: 3 * 3920, memory_bytes: 3 * 14.6 * 1024 * MIB };

export const pods = POD_ROWS.map(([name, namespace, status, ready, restarts, , , node, image], i) => ({
  name,
  namespace,
  status,
  ready,
  restarts,
  age: "2d",
  created: at(-2 * DAY),
  node,
  ip: `10.42.0.${17 + i}`,
  image,
  ...resourcesOf(name),
}));

/** GET /api/metrics?cluster=dev-stack: with its nodes, and its pods without lines. */
export const clusterMetrics = answer({
  clusters: [
    {
      ...metrics.clusters[0],
      allocatable: ALLOCATABLE,
      nodes: [
        ["cp-1", 23, 49],
        ["worker-1", 39, 60],
        ["worker-2", 44, 66],
      ].map(([name, cpu, memory]) => ({ name, ...machine(`dev-stack${name}`, 16, cpu, memory, 3, 2) })),
      pods: POD_ROWS.map(([name, namespace, , , , cpu, memory]) => ({
        name,
        namespace,
        ...workload(name, cpu, memory, false),
        containers: [],
      })),
    },
  ],
});

/** GET /api/metrics?cluster=dev-stack&namespace=default&pod=api-6d9f7c8b5-x2k4q: one pod, with its lines. */
export const podMetrics = answer({
  clusters: [
    {
      ...metrics.clusters[0],
      nodes: clusterMetrics.clusters[0].nodes,
      pods: [
        {
          name: "api-6d9f7c8b5-x2k4q",
          namespace: "default",
          ...workload("api", 118, 410, true),
          containers: [
            { name: "api", ...workload("api/api", 110, 380, true) },
            { name: "tailscale", ...workload("api/tailscale", 8, 30, true) },
          ],
        },
      ],
    },
  ],
});

const literal = (name, value) => ({ name, value });
const from = (name, source) => ({ name, value: "", valueFrom: source });
const secret = (name, object, key) => from(name, { secretKeyRef: { name: object, key } });

const container = (name, image, env) => ({
  name,
  image,
  ready: true,
  restarts: 0,
  ...asResources(RESOURCES[name === "tailscale" ? "sidecar" : name]),
  state: { running: { startedAt: at(-2 * DAY) } },
  ports: [{ containerPort: 8000, protocol: "TCP" }],
  env,
});

/** The `pod` of GET /api/clusters/{id}/pods/{namespace}/{pod} */
export const podDetail = {
  name: "api-6d9f7c8b5-x2k4q",
  namespace: "default",
  status: "Running",
  age: "2d",
  created: at(-2 * DAY),
  node: "worker-1",
  ip: "10.42.0.17",
  hostIP: "203.0.113.10",
  ...asResources(API_POD),
  labels: { app: "api", tier: "backend", "pod-template-hash": "6d9f7c8b5" },
  annotations: {},
  conditions: [
    { type: "Ready", status: "True" },
    { type: "ContainersReady", status: "True" },
  ],
  initContainers: [],
  containers: [
    container("api", "ghcr.io/exampleco/api:2.14.0", [
      literal("PORT", "8080"),
      literal("LOG_LEVEL", "info"),
      literal("PUBLIC_URL", "https://dev.exampleco.test"),
      literal("DATABASE_HOST", "postgres.data.svc"),
      literal("DATABASE_NAME", "exampleco"),
      secret("DATABASE_USER", "api-db", "username"),
      secret("DATABASE_PASSWORD", "api-db", "password"),
      literal("REDIS_URL", "redis://redis.data.svc:6379"),
      literal("OIDC_ISSUER", "https://dev.exampleco.test/auth/realms/exampleco"),
      literal("OIDC_CLIENT_ID", "api"),
      secret("OIDC_CLIENT_SECRET", "api-oidc", "client-secret"),
      literal("OBJECT_STORE_ENDPOINT", "http://object-store.data.svc:9000"),
      literal("OBJECT_STORE_BUCKET", "uploads"),
      secret("OBJECT_STORE_ACCESS_KEY", "object-store", "access-key"),
      secret("OBJECT_STORE_SECRET_KEY", "object-store", "secret-key"),
      from("SMTP_HOST", { configMapKeyRef: { name: "app-config", key: "smtp-host" } }),
      secret("SMTP_PASSWORD", "smtp", "password"),
      literal("FEATURE_SEARCH", "true"),
      literal("WORKER_CONCURRENCY", "4"),
      from("POD_NAME", { fieldRef: { fieldPath: "metadata.name" } }),
      from("POD_IP", { fieldRef: { fieldPath: "status.podIP" } }),
      from("MEMORY_LIMIT", { resourceFieldRef: { resource: "limits.memory" } }),
      literal("SENTRY_DSN", ""),
    ]),
    container("tailscale", "tailscale:1.80", []),
  ],
  volumes: [],
};

const kubeEvent = (minutes, type, reason, kind, name, message, count) => ({
  namespace: "default",
  name: `${name}.${reason.toLowerCase()}`,
  type,
  reason,
  message,
  involved_object_kind: kind,
  involved_object_name: name,
  count,
  first_timestamp: at(-minutes - 30),
  last_timestamp: at(-minutes),
  source_component: "kubelet",
});

/** GET /api/clusters/{id}/events */
export const kubeEvents = [
  kubeEvent(2, "Warning", "BackOff", "Pod", "worker-7f58d9cbb-bcd7p", "Back-off restarting failed container", 14),
  kubeEvent(12, "Warning", "Unhealthy", "Pod", "worker-7f58d9cbb-bcd7p", "Readiness probe failed: connection refused", 6),
  kubeEvent(40, "Normal", "Pulled", "Pod", "api-6d9f7c8b5-x2k4q", "Image is already on the node", 1),
  kubeEvent(40, "Normal", "ScalingReplicaSet", "Deployment", "api", "Scaled up replica set to 1", 1),
  kubeEvent(41, "Normal", "Created", "Pod", "web-5b7d4c6f9-9zqtl", "Created container web", 1),
];

const MESSAGES = [
  "INFO GET /v1/orders 200 in 18ms",
  "INFO GET /v1/customers/8821 200 in 9ms",
  "INFO POST /v1/orders 201 in 46ms",
  "INFO Published order.created to queue orders",
  "WARN Slow query, 812ms: select from order_lines where order_id = $1",
  "INFO GET /healthz 200 in 1ms",
  "INFO Refreshed signing keys from https://dev.exampleco.test/auth",
  "ERROR Upstream worker refused the connection, will retry in 5s",
  "INFO GET /v1/search?q=valve 200 in 63ms",
  "INFO GET /v1/orders/10442 200 in 12ms",
];

/** The `logs` of GET .../pods/{namespace}/{pod}/logs: one string, a line for each entry. */
export const logs = Array.from({ length: 100 }, (_, i) => {
  const time = new Date(NOW_MS - (100 - i) * 7000 + ((i * 137) % 1000)).toISOString();
  return `${time} ${MESSAGES[(i * 7) % MESSAGES.length]}`;
}).join("\n");

// ---------------------------------------------------------------------------------------------------------------------
// GET /api/deployments, GET /api/workflows
// ---------------------------------------------------------------------------------------------------------------------

const STACK_IMAGES = {
  api: "ghcr.io/exampleco/api:2.14.0",
  web: "ghcr.io/exampleco/web:2.14.0",
  worker: "ghcr.io/exampleco/worker:2.14.0",
  keycloak: "quay.io/keycloak/keycloak:26.0",
};
const WEB_IMAGES = { web: "ghcr.io/exampleco/web-2:feat-search", worker: "ghcr.io/exampleco/worker:feat-search" };

/** With the fields of GET /api/deployments/{id}; the list sends fewer. */
const deployment = (deployment_id, cluster_id, status, commit, minutes, tookSeconds, profile, repo, branch, more) => ({
  deployment_id,
  cluster_id,
  environment: "ephemeral",
  status,
  manifest_version: profile, // the server stores the name of the deployment profile here
  spec_ref: `spec-${deployment_id}`,
  resolved_images: profile === "exampleco-stack" ? STACK_IMAGES : WEB_IMAGES,
  superseded_by: null,
  deployed_by: "api:ci-deploy",
  failure_reason: null,
  deployed_at: at(-minutes),
  updated_at: at(-minutes + tookSeconds / 60),
  audit_history: [
    {
      id: 1,
      triggering_repo: repo,
      triggering_branch: branch,
      triggering_image: null,
      commit_sha: commit,
      deployment_profile_name: profile,
      resolution_strategy: "branch_discovery_with_fallback",
      resolved_images: profile === "exampleco-stack" ? STACK_IMAGES : WEB_IMAGES,
      created_at: at(-minutes),
    },
  ],
  ...more,
});

export const deployments = [
  deployment("4c1e9a77", "c7e1f0a2", "active", "8d7e18e", 40, 192, "exampleco-stack", "exampleco/stack", "main"),
  deployment("90cc12de", "3b9d2c44", "active", "b5bb832", 3 * HOUR, 245, "exampleco-stack", "exampleco/stack", "release", { environment: "staging" }),
  deployment("61ab30c4", "91ce07d3", "pending", "6afd05a", 1, 0, "exampleco-web-2", "exampleco/web", "fix/orders"),
  deployment("2f60d1b8", "f04a6b18", "failed", "532b8d0", 2 * HOUR, 346, "exampleco-web-2", "exampleco/web", "feat/search", {
    deployed_by: "api:demo",
    failure_reason: "Wave 1 was not ready after 300 seconds. worker has 0 of 1 pods ready.",
  }),
  deployment("7db0e2f1", "c7e1f0a2", "superseded", "05ad344", DAY, 200, "exampleco-stack", "exampleco/stack", "main", { superseded_by: "4c1e9a77" }),
];

const run = (id, workflow, status, minutes, tookSeconds, more) => ({
  id,
  workflow,
  cluster_id: null,
  instance_id: null,
  deployment_id: null,
  status,
  failed_step: null,
  error: null,
  undo_incomplete: false,
  created_at: at(-minutes),
  started_at: at(-minutes),
  finished_at: tookSeconds === null ? null : at(-minutes + tookSeconds / 60),
  ...more,
});

export const workflows = [
  run("1182", "provision-digitalocean", "running", 2, null, { cluster_id: "91ce07d3" }),
  run("1181", "deploy-waves", "succeeded", 40, 192, { cluster_id: "c7e1f0a2", deployment_id: "4c1e9a77" }),
  run("1180", "provision-instance-tart", "failed", HOUR, 440, {
    instance_id: "e61f3a97",
    failed_step: "ssh",
    error: "SSH did not answer on 192.168.64.23 within 420 seconds.",
  }),
  run("1179", "deploy-waves", "failed", 2 * HOUR, 346, {
    cluster_id: "f04a6b18",
    deployment_id: "2f60d1b8",
    failed_step: "wave[1].ready",
    error: "Wave 1 was not ready after 300 seconds. worker has 0 of 1 pods ready.",
  }),
];

/** The steps of run 1179. The API does not send steps yet, so this shape is a guess. */
export const workflowSteps = [
  ["audit", "deploy.load_audit", "0.1s"],
  ["kubecfg", "cluster.load_kubeconfig", "0.1s"],
  ["preflight", "kube.cluster_info", "0.8s"],
  ["plan", "deploy.plan_waves", "0.1s"],
  ["wave[0].prep", "kube.delete_jobs", "0.4s"],
  ["wave[0].apply", "kube.apply", "3s"],
  ["wave[0].restore", "deploy.restore_snapshot", "0.1s"],
  ["wave[0].restart", "deploy.ensure_rollouts", "0.6s"],
  ["wave[0].ready", "deploy.await_wave", "41s"],
  ["wave[1].prep", "kube.delete_jobs", "0.4s"],
  ["wave[1].apply", "kube.apply", "4s"],
  ["wave[1].restore", "deploy.restore_snapshot", "0.1s"],
  ["wave[1].restart", "deploy.ensure_rollouts", "0.6s"],
  ["wave[1].ready", "deploy.await_wave", "5m 0s"],
].map(([step_path, verb, took]) => ({
  step_path,
  verb,
  status: step_path === "wave[1].ready" ? "failed" : "succeeded",
  attempt: 1,
  took,
  undo_status: null,
}));

// ---------------------------------------------------------------------------------------------------------------------
// GET /api/snapshots, /api/secrets, /api/presets, /api/registry/profiles, /api/config/rules, /api/keys, /api/permissions
// ---------------------------------------------------------------------------------------------------------------------

const database = (service_name, name, size_bytes) => ({ service_name, persistence_type: "postgres", database: name, size_bytes });
const snapshot = (id, name, source, branch, services, minutes, more) => ({
  id,
  name,
  description: null,
  source_cluster_id: source.id,
  source_cluster_slug: source.slug,
  branch,
  deployment_profile: "exampleco-stack",
  services,
  total_size_bytes: services.reduce((sum, service) => sum + service.size_bytes, 0),
  is_auto: false,
  created_by: "sam",
  created_at: at(-minutes),
  ...more,
});
export const snapshots = [
  snapshot("s1", "staging-1220", clusters[1], "release", [database("postgres", "exampleco", 1.6 * GIB), database("keycloak", "keycloak", 210 * MIB)], 2 * DAY, { description: "Before release" }),
  snapshot("s2", "dev-seed", clusters[0], "main", [database("postgres", "exampleco", 412 * MIB)], 9 * DAY, { description: "Demo data" }),
  snapshot("s3", "staging-1221", clusters[1], "release", [database("postgres", "exampleco", 1.6 * GIB), database("keycloak", "keycloak", 209 * MIB)], DAY, { description: "Nightly", is_auto: true, created_by: "schedule" }),
];

const secretRow = (id, key_name, environment, created, updated) => ({
  id,
  environment,
  key_name,
  key_class: "application",
  created_at: at(-created * DAY),
  updated_at: at(-updated * DAY),
});
export const secrets = [
  secretRow(1, "REGISTRY_TOKEN", "ephemeral", 90, 12),
  secretRow(2, "SMTP_PASSWORD", "staging", 90, 40),
  secretRow(3, "DNS_API_TOKEN", "ephemeral", 61, 40),
  secretRow(4, "OIDC_CLIENT_SECRET", "staging", 61, 61),
];

const preset = (id, name, profile_name, provider, ttl, uses, minutes, description, more) => ({
  id,
  name,
  description,
  profile_name,
  environment: "ephemeral",
  service_overrides: {},
  default_branch: "main",
  default_ttl_hours: ttl,
  default_provider: provider,
  naming_strategy: null,
  created_by: "sam",
  created_at: at(-60 * DAY),
  last_used_at: at(-minutes),
  use_count: uses,
  ...more,
});
export const presets = [
  preset(1, "Full dev stack", "exampleco-stack", "digitalocean", 8, 14, 40, "Everything, with Keycloak held at a known version.", { service_overrides: { keycloak: { tag: "26.0" } } }),
  preset(2, "Local stack", "exampleco-stack", "tart", 12, 6, 4 * DAY, "The same stack on this Mac."),
  preset(3, "Web preview", "exampleco-web-2", "digitalocean", 8, 31, 2 * HOUR, "One web service, for a pull request.", { default_branch: "dev" }),
];

const service = (name, repository, port) => ({ name, repository, port, external: !repository.includes("/") });
export const profiles = [
  {
    name: "exampleco-stack",
    provider: "digitalocean",
    environment: "ephemeral",
    description: "The whole stack.",
    services: [service("api", "exampleco/api", 8000), service("web", "exampleco/web", 3000), service("worker", "exampleco/worker", 0), service("keycloak", "keycloak", 8080), service("postgres", "postgres", 5432)],
  },
  {
    name: "exampleco-web-2",
    provider: "digitalocean",
    environment: "ephemeral",
    description: "One web service.",
    services: [service("web", "exampleco/web-2", 8000), service("worker", "exampleco/worker", 0), service("tailscale", "tailscale", 0)],
  },
];
export const profileYaml = `version: "1.0"
name: exampleco-web-2
environment_type: ephemeral
resolution_strategy: branch_discovery_with_fallback

cluster:
  provider: digitalocean
  region: ams3
  cpu: 2
  memory: 4GB

services:
  - name: web
    repository: exampleco/web-2
    port: 8000
    replicas: 1
  - name: worker
    repository: exampleco/worker
    port: 0
    replicas: 1
  - name: tailscale
    repository: tailscale
    port: 0
`;

const rule = (name, branch) => ({
  name,
  description: "",
  enabled: true,
  branch_patterns: [branch],
  repo_patterns: ["exampleco/stack"],
  tag_pattern: null,
  action: "create_ephemeral",
  config: { ttl_hours: 8, deployment_profile: "exampleco-stack" },
});
export const rules = [rule("main to dev", "main"), rule("release to staging", "release")];

const key = (id, username, environment, permissions, usedMinutes, more) => ({
  id,
  username,
  environment,
  permissions,
  is_active: true,
  is_valid: true,
  description: null,
  created_by: "sam",
  created_at: at(-20 * DAY),
  expires_at: at(70 * DAY),
  last_used_at: at(-usedMinutes),
  ...more,
});
export const keys = [
  key(4, "ci-deploy", "all", ["deployments:trigger", "deployments:read"], 40, { description: "Starts deployments from the build pipeline." }),
  key(10, "build-bot", "ephemeral", ["instances:create", "instances:read", "instances:delete"], 5),
  key(2, "old-laptop", "all", ["clusters:read"], 90 * DAY, { is_active: false, is_valid: false }),
];

export const permissions = {
  "deployments:read": "View deployments",
  "deployments:trigger": "Start a deployment by hand",
  "deployments:create": "Create deployments",
  "deployments:update": "Change deployments",
  "deployments:delete": "Delete deployments",
  "clusters:read": "View clusters",
  "clusters:create": "Create clusters",
  "clusters:update": "Change clusters",
  "clusters:delete": "Destroy clusters",
  "clusters:extend": "Extend a cluster’s time",
  "instances:create": "Create instances",
  "instances:read": "View your own instances",
  "instances:renew": "Renew your own leases",
  "instances:delete": "Destroy your own instances",
  "secrets:read": "List secrets and show their values",
  "secrets:create": "Create secrets",
  "secrets:delete": "Delete secrets",
  "snapshots:read": "View snapshots",
  "snapshots:create": "Create and restore snapshots",
  "snapshots:delete": "Delete snapshots",
  "config:read": "View config",
  "config:reload": "Reload config files",
  "workflows:read": "View workflow runs",
  "events:stream": "Follow live events",
  "kubeconfig:read": "Download a kubeconfig, which gives admin access to the cluster",
};

/** Messages of the event stream */
export const events = [
  { type: "workflow_progress", timestamp: at(-0.3), data: { cluster_id: "91ce07d3", workflow: "provision-digitalocean", step_path: "ssh", message: "ssh, waiting", attempt: 7 } },
  { type: "deployment_status_changed", timestamp: at(-39), data: { cluster_id: "c7e1f0a2", deployment_id: "4c1e9a77", old_status: "deploying", new_status: "active" } },
  { type: "job_failed", timestamp: at(-65), data: { workflow: "provision-instance-tart", run_id: "1180", status: "failed", error: "SSH did not answer in 7 minutes" } },
  { type: "cluster_state_changed", timestamp: at(-113), data: { cluster_id: "f04a6b18", old_status: "active", new_status: "destroy-scheduled" } },
];

/** GET /api/health/detailed */
export const health = {
  status: "healthy",
  service: "seedpod",
  version: "2.4.2",
  timestamp: NOW,
  database: { connected: true, cluster_count: 4, deployment_count: 5, api_key_count: 3 },
  executor: { running: true, pending_outbox: 0, dead_outbox: 0 },
  timers: { running: true, next_fire_at: at(42) },
  engine: { active_runs: 1 },
  reconciler: { running: true, last_sync: at(-2 / 3) },
};

// ---------------------------------------------------------------------------------------------------------------------
// The same data for DataTable
// ---------------------------------------------------------------------------------------------------------------------
//
// A row has `id`, and for its first column `name`, `sub` (the second line), `tone` and `state` (the words for the mark).
// The value of a `usage` column is `{ value, text, series, field, response, max }`: the figure as a number (null is "no
// data"), the figure as text, and what UsageLine needs. Without `series` there is a figure and no line.
// An empty text is "" and the table decides how to show it.

const mark = (kind, status) => {
  const { tone, label } = stateOf(kind, status);
  return { tone, state: label };
};
const usage = (entry, field, response, format = formatPercent, max = 100) => {
  const value = entry?.current?.[field] ?? null;
  return { value, text: value === null ? NO_DATA : format(value), series: entry?.series, field, response, max };
};
const machineUsage = (entry, response) => ({
  cpu: usage(entry, "cpu_percent", response),
  memory: usage(entry, "memory_percent", response),
  swap: usage(entry, "swap_percent", response),
  pressure: usage(entry, "pressure_percent", response),
});
const podUsage = (entry, response) => ({
  cpu: usage(entry, "cpu_millicores", response, formatMillicores, "auto"),
  memory: usage(entry, "memory_bytes", response, formatBytes, "auto"),
});
const slugOf = (id) => [...clusters, ...instances].find((row) => row.id === id)?.slug || "";
const took = (start, end) => (end ? formatDuration((parseUTC(end) - parseUTC(start)) / 1000) : "");

const col = (key, label, kind, width, more) => ({ key, label, kind, ...(width && { width }), ...more });
const name = (label, width = 248) => col("name", label, "name", width);
const status = (width = 150) => col("state", "Status", "text", width);
const text = (key, label, width) => col(key, label, "text", width);
const when = (key, label, width) => col(key, label, "text", width, { sortValue: (row) => row[`${key}At`] });
const needsAttention = { id: "attention", label: "Needs attention", test: (row) => row.tone === "warn" || row.tone === "fail" };
const all = { id: "all", label: "All", test: () => true };

const USAGE = [
  col("cpu", "CPU", "usage", 146),
  col("memory", "Memory", "usage", 146),
  col("swap", "Swap", "usage", 146),
  col("pressure", "Pressure", "usage", 146, { limits: PRESSURE_LIMITS }),
];
const timeLeft = (width) => col("left", "Time left", "text", width, { sortValue: (row) => row.leftMinutes });
const isLive = (row) => row.tone !== "idle";

const fleetRows = [
  ...clusters.map((row) => ({
    id: row.slug,
    kind: "cluster",
    name: row.slug,
    sub: `Cluster, ${row.node_count} ${row.node_count === 1 ? "node" : "nodes"}`,
    ...mark("cluster", row.status),
    ...machineUsage(metrics.clusters.find((entry) => entry.id === row.id), metrics),
    address: row.hostname ? { text: row.hostname, href: row.cluster_url } : "",
    left: row.status === "destroyed" ? "" : left(row.expires_at),
    leftMinutes: row.status === "destroyed" ? null : minutesLeft(row.expires_at),
    repository: row.repository,
    branch: row.branch,
  })),
  ...instances.map((row) => ({
    id: row.slug,
    kind: "instance",
    name: row.slug,
    sub: `Instance, ${row.memory_mb / 1024} GB`,
    ...mark("instance", row.status),
    ...machineUsage(metrics.instances.find((entry) => entry.id === row.id), metrics),
    address: row.address || "",
    left: row.status === "failed" ? "" : left(row.expires_at),
    leftMinutes: row.status === "failed" ? null : minutesLeft(row.expires_at),
    size: `${row.vcpu} vCPU, ${row.memory_mb / 1024} GB`,
    price: `$${row.hourly_price}/h`,
    hard: row.status === "failed" ? "" : left(row.hard_expires_at),
  })),
];
// The reference shows the destroyed cluster last.
fleetRows.sort((a, b) => (a.tone === "idle") - (b.tone === "idle"));

const historyRow = (row) => ({ id: String(row.id), name: stateOf("cluster", row.to_state).label, sub: row.reason, ...mark("cluster", row.to_state), actor: row.actor, when: ago(row.timestamp), whenAt: row.timestamp });

const envSource = ({ value, valueFrom }) => {
  if (!valueFrom) return value ? ["Literal", value] : ["Empty", ""];
  const [kind, ref] = Object.entries(valueFrom)[0];
  const label = { secretKeyRef: "Secret", configMapKeyRef: "Config map", fieldRef: "Pod field", resourceFieldRef: "Resource" }[kind];
  return [label, ref.fieldPath || ref.resource || `${ref.name} / ${ref.key}`];
};

export const lists = {
  fleet: {
    label: "Filter fleet",
    columns: [name("Name"), status(138), ...USAGE, col("address", "Address", "link", 184), timeLeft()],
    rows: fleetRows,
    groups: [
      { id: "all", label: "All", test: isLive },
      {
        id: "clusters",
        label: "Clusters",
        test: (row) => row.kind === "cluster" && isLive(row),
        columns: [name("Name"), status(138), USAGE[0], USAGE[1], text("repository", "Repository", 150), text("branch", "Branch", 110), col("address", "Address", "link", 184), timeLeft()],
      },
      {
        id: "instances",
        label: "Instances",
        test: (row) => row.kind === "instance",
        columns: [name("Name"), status(138), USAGE[0], USAGE[1], text("size", "Size", 130), text("price", "Price", 90), text("address", "Address", 120), timeLeft(100), text("hard", "Hard limit")],
      },
      needsAttention,
      { id: "destroyed", label: "Destroyed", test: (row) => !isLive(row) },
    ],
    action: "Create instance",
  },
  deployments: {
    label: "Filter deployments",
    columns: [name("Deployment"), status(), text("cluster", "Cluster", 170), col("commit", "Commit", "mono", 110), text("by", "Deployed by", 150), text("took", "Duration", 110), when("when", "Started")],
    rows: deployments.map((row) => ({
      id: row.deployment_id,
      name: row.deployment_id,
      sub: row.audit_history[0].deployment_profile_name,
      ...mark("deployment", row.status),
      cluster: slugOf(row.cluster_id),
      commit: row.audit_history[0].commit_sha,
      by: row.deployed_by,
      took: row.status === "pending" ? "" : took(row.deployed_at, row.updated_at),
      when: ago(row.deployed_at),
      whenAt: row.deployed_at,
    })),
  },
  workflows: {
    label: "Filter runs",
    columns: [name("Workflow"), status(), text("target", "Target", 170), text("step", "Failed step", 190), text("took", "Duration", 110), when("when", "Started")],
    rows: workflows.map((row) => ({
      id: row.id,
      name: row.workflow,
      sub: `Run ${row.id}`,
      ...mark("workflow", row.status),
      target: slugOf(row.cluster_id || row.instance_id),
      step: row.failed_step || "",
      took: took(row.started_at, row.finished_at || NOW),
      when: ago(row.started_at),
      whenAt: row.started_at,
    })),
  },
  snapshots: {
    label: "Filter snapshots",
    columns: [name("Snapshot"), text("cluster", "Cluster", 170), col("services", "Services", "tags", 230), col("size", "Size", "text", 110, { sortValue: (row) => row.bytes }), when("when", "Created")],
    rows: snapshots.map((row) => ({ id: row.id, name: row.name, sub: row.description, ...mark("snapshot", "ready"), cluster: row.source_cluster_slug, services: row.services.map((s) => s.service_name), size: formatBytes(row.total_size_bytes), bytes: row.total_size_bytes, when: ago(row.created_at), whenAt: row.created_at })),
    action: "Create snapshot",
  },
  secrets: {
    label: "Filter secrets",
    columns: [name("Secret"), text("environment", "Environment", 200), when("made", "Created", 200), when("when", "Updated")],
    rows: secrets.map((row) => ({ id: String(row.id), name: row.key_name, tone: "none", environment: row.environment, made: ago(row.created_at), madeAt: row.created_at, when: ago(row.updated_at), whenAt: row.updated_at })),
    groups: [all, ...["ephemeral", "staging"].map((id) => ({ id, label: id, test: (row) => row.environment === id }))],
    action: "Create secret",
  },
  presets: {
    label: "Filter presets",
    columns: [name("Preset"), text("profile", "Profile", 230), text("provider", "Provider", 160), col("ttl", "Time to live", "text", 130, { sortValue: (row) => row.hours }), when("when", "Last used")],
    rows: presets.map((row) => ({ id: String(row.id), name: row.name, sub: row.description, tone: "none", profile: row.profile_name, provider: row.default_provider, ttl: `${row.default_ttl_hours}h`, hours: row.default_ttl_hours, when: ago(row.last_used_at), whenAt: row.last_used_at })),
    action: "Create preset",
  },
  config: {
    label: "Filter config",
    columns: [name("Name"), status(), text("kind", "Kind", 170), text("match", "Matches", 280), col("file", "File", "mono")],
    rows: [
      ...rules.map((row) => ({ id: row.name, name: row.name, sub: "Deployment rule", tone: row.enabled ? "ok" : "idle", state: row.enabled ? "Enabled" : "Disabled", kind: "Rule", match: `${row.repo_patterns[0]}, ${row.branch_patterns[0]}`, file: "deployment-rules.yml" })),
      ...profiles.map((row) => ({ id: row.name, name: row.name, sub: `${row.services.length} services`, tone: "none", state: "", kind: "Profile", match: "", file: `${row.name}.yml` })),
    ],
  },
  keys: {
    label: "Filter keys",
    columns: [name("API key"), status(), text("environment", "Environment", 160), col("permissions", "Permissions", "tags", 440), when("when", "Last used")],
    rows: keys.map((row) => ({ id: String(row.id), name: row.username, sub: `Key ${row.id}`, tone: row.is_active ? "ok" : "idle", state: row.is_active ? "Active" : "Revoked", environment: row.environment === "all" ? "All" : row.environment, permissions: row.permissions, when: ago(row.last_used_at), whenAt: row.last_used_at })),
    action: "Create API key",
  },
  pods: {
    label: "Filter pods",
    columns: [name("Pod"), status(142), text("ready", "Ready", 60), text("restarts", "Restarts", 76), col("cpu", "CPU", "usage", 66), col("memory", "Memory", "usage", 92), text("node", "Node", 76), text("namespace", "Namespace", 94), col("image", "Image", "mono")],
    rows: pods.map((row, i) => {
      const [, short, rest] = row.name.match(/^(.+?)-((?:[a-z0-9]+-)?[a-z0-9]{5}|\d+)$/);
      return { id: row.name, name: short, sub: /^\d+$/.test(rest) ? `Replica ${rest}` : rest, ...mark("pod", row.status), ready: row.ready, restarts: row.restarts, ...podUsage(clusterMetrics.clusters[0].pods[i], clusterMetrics), node: row.node, namespace: row.namespace, image: row.image };
    }),
    groups: [all, { id: "app", label: "App", test: (row) => row.namespace === "default" }, needsAttention],
  },
  nodes: {
    label: "Nodes",
    columns: [name("Node", 200), ...USAGE],
    rows: clusterMetrics.clusters[0].nodes.map((row, i) => ({ id: row.name, name: row.name, sub: i ? "Worker" : "Control plane", tone: "ok", state: "Ready", ...machineUsage(row, clusterMetrics) })),
  },
  containers: {
    label: "Containers",
    columns: [name("Container", 200), text("state", "Status", 140), col("cpu", "CPU", "usage", 156), col("memory", "Memory", "usage", 176), col("image", "Image", "mono")],
    rows: podDetail.containers.map((row, i) => ({ id: row.name, name: row.name, sub: i ? "Sidecar" : "Main", ...mark("pod", "Running"), ...podUsage(podMetrics.clusters[0].pods[0].containers[i], podMetrics), image: row.image })),
  },
  env: {
    label: "Filter variables",
    columns: [col("name", "Variable", "mono", 270), text("source", "Source", 120), col("value", "Value or reference", "mono")],
    rows: podDetail.containers[0].env.map((row) => ({ id: row.name, name: row.name, source: envSource(row)[0], value: envSource(row)[1] })),
    groups: [all, { id: "secrets", label: "Secrets", test: (row) => row.source === "Secret" }, { id: "literals", label: "Literals", test: (row) => row.source === "Literal" }],
  },
  events: {
    label: "Filter events",
    columns: [name("Event"), text("object", "Object", 160), text("message", "Message", 360), text("count", "Count")],
    rows: kubeEvents.map((row, i) => ({ id: String(i), name: row.reason, sub: ago(row.last_timestamp), tone: row.type === "Warning" ? "warn" : "ok", state: row.type, object: `${row.involved_object_kind}/${row.involved_object_name}`, message: row.message, count: row.count })),
    groups: [all, { id: "warnings", label: "Warnings", test: (row) => row.tone === "warn" }],
  },
  history: {
    label: "Filter history",
    columns: [name("State"), text("actor", "Actor", 200), when("when", "Time")],
    rows: audit.map(historyRow),
  },
  steps: {
    label: "Filter steps",
    columns: [name("Step"), status(130), text("attempt", "Attempt", 90), text("took", "Duration", 110), text("undo", "Undo")],
    rows: workflowSteps.map((row) => ({ id: row.step_path, name: row.step_path, sub: row.verb, ...mark("workflow", row.status), attempt: row.attempt, took: row.took, undo: row.undo_status || "" })),
    groups: [all, { id: "failed", label: "Failed", test: (row) => row.tone === "fail" }, { id: "undone", label: "Undone", test: (row) => Boolean(row.undo) }],
  },
};
