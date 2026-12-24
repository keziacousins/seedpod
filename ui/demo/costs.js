/**
 * What machines cost (DR-0075): made-up machines of the last five months, the fields the API adds to a cluster and an
 * instance, and `GET /api/costs`. Times are relative to now.
 */
import { HIDDEN } from "./clusters.js";
import { ApiError, ok } from "./respond.js";

const HOUR = 3600000;
const DAY = 24 * HOUR;
const MONTH_CAP = 672; // DigitalOcean bills no more hours of a droplet in a month

const iso = (ms) => new Date(ms).toISOString().replace("Z", "+00:00");

const size = (name, vcpu, memory_mb, disk_gb, price) => ({ name, vcpu, memory_mb, disk_gb, price });
const S2 = size("s-2vcpu-4gb", 2, 4096, 80, 0.03571);
const S4 = size("s-4vcpu-8gb", 4, 8192, 160, 0.07143);
const S8 = size("s-4vcpu-16gb-amd", 4, 16384, 200, 0.125);
const S16 = size("s-8vcpu-16gb", 8, 16384, 320, 0.14286);
const ASKED = { name: null, vcpu: 4, memory_mb: 8192, disk_gb: 25 };

/** The clusters of the Fleet that are billed: their size, and how long ago they started. */
const LIVE = {
  "dev-stack": { got: S4, created_by: "api:ci-deploy" },
  staging: { got: S8, created_by: "key:release-bot", ago: 63 * DAY },
  "web-preview": { got: S4, created_by: "api:ci-deploy", estimated: true },
  "orders-preview": { got: S4, created_by: "api:ci-deploy" },
  "pr-209": { got: S2, created_by: "api:ci-deploy", lived: 26 * HOUR },
};

// kind, name, days since it started, hours it lived, size, environment, repository, created by, more
const PAST = [
  ["cluster", "shop-perf", 4, 30, S16, "ephemeral", "exampleco/shop", "key:alex"],
  ["cluster", "pr-231", 9, 7.5, S4, "ephemeral", "exampleco/web", "api:ci-deploy"],
  ["instance", "render-7", 6, 52, S8, "ephemeral", null, "key:build-bot"],
  ["instance", "nightly-db", 17, 11, S4, "staging", null, "key:build-bot"],
  ["cluster", "demo-autumn", 26, 190, S4, "staging", "exampleco/stack", "key:sam"],
  ["cluster", "pr-198", 30, 5, S2, "ephemeral", "exampleco/web", "api:ci-deploy"],
  ["cluster", "search-spike", 38, 96, S8, "ephemeral", "exampleco/search", "key:alex"],
  ["instance", "load-gen", 41, 3.2, S16, "ephemeral", null, "key:alex"],
  ["cluster", "pr-176", 47, 28, S4, "ephemeral", "exampleco/web", "api:ci-deploy", { estimated: true }],
  ["instance", "render-6", 52, 71, S8, "ephemeral", null, "key:build-bot"],
  ["cluster", "billing-trial", 58, 340, S4, "staging", "exampleco/billing", "key:sam"],
  ["cluster", "old-import", 66, 44, null, "ephemeral", "exampleco/stack", "discovered"],
  ["cluster", "pr-150", 72, 9, S2, "ephemeral", "exampleco/web", "api:ci-deploy", { estimated: true }],
  ["cluster", "shop-preview", 80, 210, S4, "ephemeral", "exampleco/shop", "api:ci-deploy", { estimated: true }],
  ["instance", "gpu-check", 85, 20, S16, "ephemeral", null, "key:alex"],
  ["cluster", "sales-demo", 96, 800, S8, "production", "exampleco/stack", "key:sam", { estimated: true }],
  ["instance", "migrate-once", 101, 2, S2, "staging", null, "key:sam", { estimated: true }],
  ["cluster", "pr-101", 112, 33, S4, "ephemeral", "exampleco/web", "api:ci-deploy", { estimated: true }],
  ["cluster", "search-first", 121, 260, S4, "ephemeral", "exampleco/search", "key:alex", { estimated: true }],
  ["instance", "render-1", 133, 90, S8, "ephemeral", null, "key:build-bot", { estimated: true }],
  ["cluster", "stack-trial", 141, 400, S4, "staging", "exampleco/stack", "key:sam", { estimated: true }],
  // tart does not bill, so this is never in the costs
  ["instance", "laptop-build", 12, 6, S4, "ephemeral", null, "key:build-bot", { provider: "tart" }],
];

const monthOf = (ms) => iso(ms).slice(0, 7);
const monthStart = (month) => Date.parse(`${month}-01T00:00:00Z`);
function nextMonth(month) {
  const date = new Date(monthStart(month));
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}

/** The hours of a machine in a month, or in all its months with no `month`. */
function hoursOf(machine, now, month) {
  const end = machine.ended ?? now;
  if (!month) {
    let total = 0;
    for (let at = monthOf(machine.started); at <= monthOf(end); at = nextMonth(at)) total += hoursOf(machine, now, at);
    return total;
  }
  const inside = Math.min(end, monthStart(nextMonth(month))) - Math.max(machine.started, monthStart(month));
  return Math.min(MONTH_CAP, Math.max(0, inside) / HOUR);
}

const costOf = (machine, hours) => (machine.price === null ? null : hours * machine.price);

/** The fields the API adds to a cluster or an instance. */
function fields(machine, got, requested, now) {
  return {
    node_size: { requested, selected: got && { name: got.name, vcpu: got.vcpu, memory_mb: got.memory_mb, disk_gb: got.disk_gb } },
    billed: machine.billed,
    hourly_price: machine.price,
    price_estimated: machine.estimated,
    cost: machine.billed ? costOf(machine, hoursOf(machine, now)) : null,
  };
}

/**
 * Adds the machines to `data`, a world's: the fields to its clusters and instances, the list behind the costs, and the
 * records of the machines that are long gone, so that their panels open.
 */
export function seedCosts(data, now = Date.now()) {
  const machines = [];
  for (const cluster of data.clusters) {
    const live = LIVE[cluster.slug];
    if (!live) continue;
    if (live.ago) cluster.created_at = iso(now - live.ago);
    const started = Date.parse(cluster.created_at);
    const machine = {
      ...{ kind: "cluster", row: cluster, got: live.got, created_by: live.created_by, billed: true, started },
      ...{ ended: live.lived ? started + live.lived : null, price: live.got.price, estimated: Boolean(live.estimated) },
    };
    machines.push(machine);
    Object.assign(cluster, fields(machine, live.got, ASKED, now), {
      cost_per_hour: live.got.price,
      total_cost: costOf(machine, hoursOf(machine, now)),
    });
  }
  for (const instance of data.instances) {
    const asked = { name: instance.size, vcpu: instance.vcpu, memory_mb: instance.memory_mb, disk_gb: 80 };
    Object.assign(instance, { node_size: { requested: asked, selected: null }, billed: false, price_estimated: false, cost: null });
  }

  data.pastClusters = [];
  data.pastInstances = [];
  for (const [kind, name, ago, lived, got, environment, repository, created_by, more = {}] of PAST) {
    const started = now - ago * DAY;
    const ended = Math.min(now - HOUR, started + lived * HOUR);
    const billed = more.provider !== "tart";
    const machine = {
      ...{ kind, created_by, billed, started, ended, got },
      ...{ price: billed && got ? got.price : null, estimated: Boolean(more.estimated) },
    };
    const common = {
      ...{ id: `past-${name}`, slug: name, environment, provider: more.provider || "digitalocean", status: "destroyed" },
      ...{ created_at: iso(started), updated_at: iso(ended), expires_at: null, failure_reason: null },
    };
    if (kind === "cluster") {
      machine.row = {
        ...data.clusters.find((row) => row.slug === "pr-209"),
        ...common,
        ...{ name, repository, branch: "main", origin: created_by === "discovered" ? "discovered" : "managed" },
      };
      data.pastClusters.push(machine.row);
    } else {
      machine.row = {
        ...data.instances[0],
        ...common,
        ...{ template: "small-cloud", size: "medium", vcpu: got.vcpu, memory_mb: got.memory_mb, address: null, login: null },
        ...{ hard_expires_at: null, destroyed_at: iso(ended) },
      };
      data.pastInstances.push(machine.row);
    }
    const requested = kind === "instance" ? { name: "medium", vcpu: got.vcpu, memory_mb: got.memory_mb, disk_gb: 80 } : ASKED;
    Object.assign(machine.row, fields(machine, got, created_by === "discovered" ? null : requested, now));
    if (kind === "cluster") Object.assign(machine.row, { cost_per_hour: machine.price ?? 0, total_cost: machine.row.cost ?? 0 });
    machines.push(machine);
  }
  data.machines = machines;
}

function itemOf(machine, month, now) {
  const { row, kind } = machine;
  const ended = machine.ended ?? (HIDDEN.includes(row.status) ? Date.parse(row.updated_at) : null);
  const hours = hoursOf({ ...machine, ended }, now, month);
  return {
    ...{ kind, id: row.id, name: row.slug, slug: row.slug, status: row.status, environment: row.environment },
    ...{ repository: kind === "cluster" ? row.repository : null, branch: kind === "cluster" ? row.branch : null },
    ...{ template: kind === "instance" ? row.template : null, created_by: machine.created_by, provider: row.provider },
    ...{ size: machine.got?.name ?? null, hourly_price: machine.price, price_estimated: machine.estimated },
    ...{ running: ended === null, started_at: iso(machine.started), ended_at: ended === null ? null : iso(ended) },
    ...{ hours, cost: costOf(machine, hours) },
  };
}

function costs(world, query) {
  const now = Date.now();
  const month = query.get("month") || monthOf(now);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError(422, `'${month}' is not a month: use YYYY-MM`);
  const billed = world.machines.filter((machine) => machine.billed);
  const itemsOf = (at) => billed.map((machine) => itemOf(machine, at, now)).filter((item) => item.hours > 0);
  const months = [];
  const first = billed.length ? monthOf(Math.min(...billed.map((machine) => machine.started))) : null;
  for (let at = first; at && at <= monthOf(now); at = nextMonth(at)) {
    const items = itemsOf(at);
    const sum = (kind) => items.filter((item) => item.kind === kind).reduce((total, item) => total + (item.cost ?? 0), 0);
    months.unshift({
      ...{ month: at, cost: sum("cluster") + sum("instance"), clusters: sum("cluster"), instances: sum("instance") },
      estimated: items.some((item) => item.price_estimated && item.cost !== null),
      unpriced: items.filter((item) => item.cost === null).length,
    });
  }
  const running = billed.map((machine) => itemOf(machine, monthOf(now), now)).filter((item) => item.running);
  return {
    ...{ now: iso(now), currency: "USD", month, running: running.length, running_unpriced: running.filter((item) => item.hourly_price === null).length, months: months.slice(0, 24) },
    rate_estimated: running.some((item) => item.price_estimated && item.hourly_price !== null),
    rate_per_hour: running.reduce((total, item) => total + (item.hourly_price ?? 0), 0),
    items: itemsOf(month),
  };
}

export const routes = { "GET /api/costs": (world, _, query) => ok(costs(world, query)) };
