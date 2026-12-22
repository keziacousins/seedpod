/**
 * The workflow runs, their steps and the timers of the demo API, as `seedpod/api/routers/workflows.py` and `timers.py`
 * send them. `seed` is the data at the start of a world. The steps are made up here from the workflow of a run, after
 * the files in `config/workflows/`.
 */
import * as sample from "../src/gallery/sample.js";
import { ApiError, ok } from "./respond.js";

const NOW = Date.parse(sample.NOW);
const at = (minutes) => new Date(NOW + minutes * 60000).toISOString().replace("Z", "+00:00");

/** The IDs of the runs. The numbers of the gallery are their first four characters. */
export const RUN = Object.fromEntries(
  ["1172", "1173", "1174", "1175", "1176", "1177", "1178", "1179", "1180", "1181", "1182", "1183"].map((n) => [n, `${n}c0de-5eed-4a1f-9b2d-3f6a0000${n}`]),
);

/** What is made up about a run beyond its row: the step it is at, and the steps that went another way. */
const NOTES = {
  [RUN["1172"]]: { at: "trust_host" },
  [RUN["1173"]]: { at: "ssh", stuck: true },
  [RUN["1174"]]: { at: "create", undo: { create: "failed" }, error: "digitalocean.create_instance: server-side failure (503)" },
  [RUN["1175"]]: { at: "droplet", undo: { create: "failed" } },
  [RUN["1176"]]: { went: { tailscale: "the DaemonSet did not go within 45 seconds" } },
  [RUN["1178"]]: { at: "destroy" },
  [RUN["1179"]]: { at: "wave[1].ready", error: "gate timed out after 300.0s; last poll: deployment/worker" },
  [RUN["1180"]]: { at: "ssh", undo: { create: "done" }, error: "gate timed out after 180.0s; last poll: connection refused" },
  [RUN["1182"]]: { at: "ssh", attempt: 1 },
  [RUN["1183"]]: { at: "wave[0].ready" },
};

const row = (n, workflow, status, minutes, tookSeconds, more) => ({
  id: RUN[n],
  workflow,
  cluster_id: null,
  instance_id: null,
  deployment_id: null,
  status,
  failed_step: null,
  error: null,
  undo_incomplete: null,
  created_at: at(-minutes),
  started_at: at(-minutes),
  finished_at: tookSeconds === null ? null : at(-minutes + tookSeconds / 60),
  ...more,
});

/** The error of a run is `{kind, step, message}`. */
const failed = (step, message, kind = "permanent") => ({ failed_step: step, error: { kind, step, message } });

export const seed = () => ({
  workflows: [
    row("1183", "deploy-waves", "running", 2, null, { cluster_id: "3b9d2c44", deployment_id: "a8d41f07-5c2e-4b8a-9f31-0c6e2d7a9b15" }),
    row("1182", "provision-digitalocean", "running", 2, null, { cluster_id: "91ce07d3" }),
    // Cancelled, and undoing what it made. Not on a cluster that has a run: Seedpod allows one at a time.
    row("1172", "provision-instance-tart", "compensating", 4, null, {
      instance_id: "8e93f1a6",
      ...failed("trust_host", "cancelled", "cancelled"),
    }),
    row("1181", "deploy-waves", "succeeded", 40, 192, { cluster_id: "c7e1f0a2", deployment_id: "4c1e9a77" }),
    row("1180", "provision-instance-tart", "failed", 60, 440, {
      instance_id: "e61f3a97",
      ...failed("ssh", "gate timed out after 180.0s; last poll: connection refused"),
    }),
    row("1179", "deploy-waves", "failed", 120, 346, {
      cluster_id: "f04a6b18",
      deployment_id: "2f60d1b8",
      ...failed("wave[1].ready", "gate timed out after 300.0s; last poll: deployment/worker"),
    }),
    row("1178", "destroy-instance", "blocked", 8, null, { instance_id: "e61f3a97" }),
    row("1177", "snapshot-restore", "failed", 200, 41, {
      cluster_id: "3b9d2c44",
      error: { kind: "unreachable", message: "Seedpod cannot tell whether the restore of postgres worked: no route to host" },
    }),
    row("1176", "destroy-cloud", "succeeded", 1500, 95, { cluster_id: "0ab7741e" }),
    row("1175", "provision-digitalocean", "failed", 2900, 610, {
      cluster_id: "0ab7741e",
      undo_incomplete: ["create"],
      ...failed("droplet", "digitalocean.get_instance: server-side failure (503)", "transient"),
    }),
    // The create ended with no ID, and the undo could not look for the machine either.
    row("1174", "provision-digitalocean", "failed", 3000, 310, {
      cluster_id: "f04a6b18",
      undo_incomplete: ["create"],
      ...failed("create", "digitalocean.create_instance: server-side failure (503)", "transient"),
    }),
    // An error inside Seedpod: no failed step, nothing undone, and the step stays as it was.
    row("1173", "provision-digitalocean", "failed", 3100, 200, {
      cluster_id: "91ce07d3",
      error: { kind: "permanent", step: null, message: "KeyError: 'address'" },
    }),
  ],
});

// ---- the steps ----

const RETRIES = { api_default: [3, 2, 30], ssh_default: [3, 5, 60], kubectl_default: [3, 2, 15] };
const step = (path, verb, more = {}) => ({ path, verb, took: 1, ...more });
const retried = (name) => {
  const [max_attempts, base_delay_seconds, max_delay_seconds] = RETRIES[name];
  return { retry: { max_attempts, base_delay_seconds, factor: 2, max_delay_seconds } };
};
const gate = (timeout_seconds, interval_seconds) => ({ gate: { timeout_seconds, interval_seconds, settle_seconds: null } });

const wave = (n) =>
  [
    step("prep", "deploy.prepare_wave"),
    step("apply", "kube.apply_docs", { took: 4, timeout_seconds: 300, ...retried("kubectl_default") }),
    step("restore", "deploy.restore_snapshot", { timeout_seconds: 600 }),
    step("restart", "deploy.ensure_rollouts", { timeout_seconds: 60, ...retried("kubectl_default") }),
    step("ready", "deploy.await_wave", { took: 48, ...gate(n === 1 ? 300 : 600, 5) }),
  ].map((item) => ({ ...item, path: `wave[${n}].${item.path}` }));

const DEPLOY_HEAD = [
  step("audit", "deploy.load_audit"),
  step("kubecfg", "cluster.load_kubeconfig"),
  step("preflight", "kube.cluster_info", { timeout_seconds: 30, ...retried("kubectl_default") }),
  step("plan", "deploy.plan_waves", { timeout_seconds: 30 }),
];

const WORKFLOWS = {
  "deploy-waves": [...DEPLOY_HEAD, ...wave(0), ...wave(1)],
  "deploy-rollback": [step("kubecfg", "cluster.load_kubeconfig"), step("undo", "kube.rollout_undo", { timeout_seconds: 120 })],
  "provision-digitalocean": [
    step("spec", "cluster.load_spec", { timeout_seconds: 30 }),
    step("create", "infra.create_instance", { undoable: true, took: 4, timeout_seconds: 300 }),
    step("droplet", "infra.await_instance", { took: 58, ...gate(600, 20) }),
    step("dns", "dns.create_record", { undoable: true, ...retried("api_default") }),
    step("ssh", "k3s.await_ssh", { took: 64, ...gate(420, 10) }),
    step("k3s", "k3s.install", { took: 90, timeout_seconds: 300, ...retried("ssh_default") }),
    step("kubeconfig", "k3s.fetch_kubeconfig", { timeout_seconds: 60, ...retried("ssh_default") }),
  ],
  "provision-instance-tart": [
    step("spec", "instance.load_spec", { timeout_seconds: 30 }),
    step("create", "instance.create", { undoable: true, took: 11, timeout_seconds: 120 }),
    step("vm", "infra.await_instance", { took: 9, ...gate(120, 2) }),
    step("ssh", "k3s.await_ssh", { took: 420, ...gate(180, 10) }),
    step("trust_host", "k3s.trust_host_keys", { timeout_seconds: 310, ...retried("ssh_default") }),
    step("boot", "instance.boot", { timeout_seconds: 300 }),
  ],
  "destroy-cloud": [
    step("infra", "cluster.load_infra", { timeout_seconds: 30 }),
    step("tailscale", "kube.delete_daemonset", { took: 45, ...gate(45, 5) }),
    step("destroy", "infra.destroy_instance", { took: 40, ...gate(900, 15) }),
  ],
  "destroy-instance": [
    step("infra", "instance.load_infra", { timeout_seconds: 30 }),
    step("destroy", "instance.destroy", { timeout_seconds: 120, ...retried("api_default") }),
  ],
};

const shown = (name, value) => ({ name, value, hidden: false });
const hidden = (name) => ({ name, value: null, hidden: true });

/** Made-up input and output of a step, with what the server hides. */
function valuesOf(run, path, verb) {
  const owner = run.cluster_id ? shown("cluster_id", run.cluster_id) : shown("instance_id", run.instance_id);
  const kubeconfig = hidden("kubeconfig");
  const known = {
    "deploy.load_audit": [
      [shown("deployment_id", run.deployment_id)],
      [
        hidden("manifests"),
        shown("rollout_timeout_seconds", 300),
        shown("resolved_images", { api: "ghcr.io/exampleco/api:b5bb832", worker: "ghcr.io/exampleco/worker:b5bb832" }),
      ],
    ],
    "deploy.await_wave": [[kubeconfig, shown("deployments", ["api", "worker"]), shown("jobs", ["migrate"])], []],
    "cluster.load_kubeconfig": [[owner], [kubeconfig]],
    "infra.create_instance": [[shown("provider", "digitalocean"), hidden("spec")], [shown("resource_ids", { droplet: "4471" })]],
    "instance.create": [[shown("slug", "scratch"), shown("vcpu", 2), shown("memory_mb", 4096)], [shown("resource_ids", { vm: "spi-scratch" })]],
    "k3s.await_ssh": [[shown("host", "192.168.64.23")], []],
  };
  const [input, output] = known[verb] || [[owner], []];
  return { input, output };
}

const iso = (ms) => new Date(ms).toISOString().replace("Z", "+00:00");

/** The steps of a run, up to where it is. A run that the demo ended has gone through all of them. */
function stepsOf(run) {
  const list = WORKFLOWS[run.workflow] || [];
  if (run.workflow === "snapshot-restore") return [];
  const notes = NOTES[run.id] || {};
  const atStep = run.status === "succeeded" ? null : run.failed_step || notes.at || list[0]?.path;
  const found = list.findIndex((item) => item.path === atStep);
  const cut = run.status === "succeeded" ? list.length : Math.max(0, found);
  let clock = Date.parse(run.started_at);
  return list.map(({ path, verb, took, retry = null, timeout_seconds = null, gate: waits = null, undoable = false }, i) => {
    const reached = i <= cut && i < list.length;
    let status = i < cut ? "succeeded" : "not_started";
    let error = null;
    if (i === cut && notes.stuck) status = "running";
    else if (i === cut && run.error?.kind === "cancelled") status = "cancelled";
    else if (i === cut && run.status === "failed") {
      status = "failed";
      error = { kind: run.error.kind, message: notes.error || run.error.message };
    } else if (i === cut && ["running", "blocked"].includes(run.status)) status = waits ? "gating" : "running";
    else if (i === cut && run.status === "cancelled") status = "cancelled";
    if (notes.went?.[path]) {
      status = "failed_continued";
      error = { kind: "transient", message: notes.went[path] };
    }
    const started = reached ? iso(clock) : null;
    const unfinished = status === "running" || status === "gating";
    if (reached && !unfinished) clock += took * 1000;
    // As the engine: after a failed provision every step that started has an undo status.
    const compensated = run.status === "failed" && run.workflow.startsWith("provision") && reached && Boolean(run.failed_step);
    const { input, output } = valuesOf(run, path, verb);
    return {
      ...{ path, verb, status, error, retry, timeout_seconds, gate: waits, undoable, repeats: false },
      attempt: reached ? 1 : null,
      interrupted_count: reached ? 0 : null,
      undo_status: compensated ? notes.undo?.[path] || "skipped" : null,
      started_at: started,
      finished_at: reached && !unfinished ? iso(clock) : null,
      input: reached ? input : [],
      output: reached && !unfinished && status !== "failed" ? output : null,
    };
  });
}

/** A deploy that has not planned yet: the rounds of the loop are not known. */
function repeating(steps) {
  if (steps.find((item) => item.path === "plan")?.status === "succeeded") return steps;
  const body = steps.filter((item) => item.path.startsWith("wave[0]."));
  return [
    ...steps.filter((item) => !item.path.startsWith("wave[")),
    ...body.map((item) => ({ ...item, path: item.path.replace("[0]", "[*]"), repeats: true })),
  ];
}

export function runDetail(world, id) {
  const run = world.workflows.find((item) => item.id === id);
  if (!run) throw new ApiError(404, id);
  const list = stepsOf(run);
  return {
    ...run,
    initiated_by: run.workflow === "snapshot-restore" ? "api:demo" : null,
    cancel_requested: run.error?.kind === "cancelled",
    workflow_version: 1,
    definition_matches: run.workflow in WORKFLOWS,
    steps: run.workflow === "deploy-waves" ? repeating(list) : list,
  };
}

// ---- the timers ----

const timer = (aggregate_type, aggregate_id, timer_key, fire_at) => ({ aggregate_type, aggregate_id, timer_key, fire_at });

/** As the machine sets them: from the state and the end of each cluster and instance. */
function timers(world) {
  const clusters = world.clusters.flatMap((cluster) => {
    if (cluster.status === "destroy-scheduled") return [timer("cluster", cluster.id, "destroy", cluster.updated_at || cluster.created_at)];
    return ["active", "failed"].includes(cluster.status) && cluster.expires_at
      ? [timer("cluster", cluster.id, "ttl", cluster.expires_at)]
      : [];
  });
  const instances = world.instances
    .filter((instance) => instance.status !== "destroyed" && instance.expires_at)
    .map((instance) => timer("instance", instance.id, "expiry", instance.expires_at));
  return [...clusters, ...instances].sort((a, b) => Date.parse(a.fire_at) - Date.parse(b.fire_at));
}

export const routes = {
  "GET /api/workflows": (world) => ok({ workflows: world.workflows }),
  "GET /api/workflows/:id": (world, { id }) => ok(runDetail(world, id)),
  "GET /api/timers": (world) => ok({ timers: timers(world) }),
};
