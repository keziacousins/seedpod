/** The API keys of the demo API, as `seedpod/api/routers/keys.py` answers. Every key is made up. */
import * as sample from "../src/gallery/sample.js";
import { ApiError, invalid, ok } from "./respond.js";

// As `seedpod/api/permissions.py` has them.
const PERMISSIONS = {
  "*": "Full administrative access to all resources",
  "deployments:create": "Create new deployments",
  "deployments:read": "View deployment information",
  "deployments:update": "Update existing deployments",
  "deployments:delete": "Delete deployments",
  "deployments:trigger": "Trigger manual deployments",
  "deployments:*": "All deployment permissions",
  "clusters:create": "Create new clusters",
  "clusters:read": "View cluster information",
  "clusters:update": "Update cluster configuration",
  "clusters:delete": "Destroy clusters",
  "clusters:extend": "Extend cluster TTL",
  "clusters:*": "All cluster permissions",
  "instances:create": "Request bare VM instances",
  "instances:read": "View your own instances",
  "instances:renew": "Renew the lease on your own instances",
  "instances:delete": "Destroy your own instances",
  "instances:*": "All instance permissions",
  "secrets:read": "List secrets and show their values",
  "secrets:create": "Create new secrets",
  "secrets:delete": "Delete secrets",
  "secrets:*": "All secret permissions",
  "config:read": "View system configuration",
  "config:reload": "Reload configuration files",
  "events:stream": "Subscribe to real-time event stream (SSE)",
  "workflows:read": "View workflow run history and armed timers",
  "workflows:*": "All workflow permissions",
  "snapshots:read": "View snapshot metadata and restore history",
  "snapshots:create": "Create and restore snapshots",
  "snapshots:delete": "Delete snapshots",
  "snapshots:*": "All snapshot permissions",
  "kubeconfig:read": "Download a cluster's kubeconfig (admin access to the cluster itself)",
};
const CATEGORIES = {
  "Administrative": ["*"],
  "Deployments": ["deployments:*", "deployments:create", "deployments:read", "deployments:update", "deployments:delete", "deployments:trigger"],
  "Clusters": ["clusters:*", "clusters:create", "clusters:read", "clusters:update", "clusters:delete", "clusters:extend"],
  "Instances": ["instances:*", "instances:create", "instances:read", "instances:renew", "instances:delete"],
  "Secrets": ["secrets:*", "secrets:read", "secrets:create", "secrets:delete"],
  "Configuration": ["config:read", "config:reload"],
  "Events": ["events:stream"],
  "Workflows": ["workflows:*", "workflows:read"],
  "Snapshots": ["snapshots:*", "snapshots:read", "snapshots:create", "snapshots:delete"],
  "Kubeconfig": ["kubeconfig:read"],
};
const ENVIRONMENTS = ["all", "local", "development", "ephemeral", "staging", "production", "exampleco-dev"];
const HOUR = 3600000;

const stamp = (ms) => new Date(ms).toISOString().replace("Z", "+00:00");

export function seed() {
  const admin = { ...sample.keys[0], id: 1, username: "admin", permissions: ["*"], description: null, created_by: null };
  const old = { ...sample.keys[0], id: 7, username: "nightly", permissions: ["clusters:read", "events:stream"], description: null };
  return { keys: [admin, ...sample.keys, { ...old, expires_at: "2026-01-01T00:00:00+00:00" }] };
}

const answerOf = (row) => ({
  ...row,
  is_valid: row.is_active && (!row.expires_at || Date.parse(row.expires_at) > Date.now()),
});

/** The server refuses a change that leaves no key that can manage keys. */
function keepAnAdmin(world, row) {
  const admin = (key) => answerOf(key).is_valid && key.permissions.includes("*") && key.environment === "all";
  if (admin(row) && !world.keys.some((key) => key.id !== row.id && admin(key))) {
    throw new ApiError(
      409,
      `api key ${row.id} is the last usable key that can manage keys; create another one with '*' for all environments first`,
    );
  }
}

function find(world, id) {
  if (!/^\d+$/.test(id)) throw new ApiError(422, "key_id: Input should be a valid integer");
  const row = world.keys.find((key) => key.id === Number(id));
  if (!row) throw new ApiError(404, id);
  return row;
}

function create(world, body) {
  const environment = body.environment || "all";
  if (typeof body.username !== "string") throw invalid("username", "Field required");
  if (!body.username.trim()) throw invalid("username", "String should have at least 1 character");
  const unknown = (body.permissions || []).find((permission) => !Object.hasOwn(PERMISSIONS, permission));
  if (unknown) throw invalid("permissions", `Value error, unknown permission '${unknown}'; GET /api/permissions lists them`);
  if (body.expires_hours != null && !(body.expires_hours > 0)) throw invalid("expires_hours", "Input should be greater than 0");
  if (!ENVIRONMENTS.includes(environment)) {
    throw new ApiError(400, `unknown environment '${environment}'; use 'all' or a known environment`);
  }
  const now = Date.now();
  const id = Math.max(...world.keys.map((key) => key.id)) + 1;
  const row = {
    ...{ id, username: body.username.trim(), environment, permissions: [...(body.permissions || [])], is_active: true },
    ...{ description: body.description ?? null, created_by: "admin", created_at: stamp(now), last_used_at: null },
    expires_at: body.expires_hours ? stamp(now + body.expires_hours * HOUR) : null,
  };
  world.keys.unshift(row);
  return { status: 201, body: { api_key: `seedpod_${environment}_EXAMPLE-ONLY-not-a-real-key-${id}`, ...answerOf(row) } };
}

function update(world, id, { description, expires_at }) {
  const row = find(world, id);
  if (expires_at !== undefined && expires_at !== null) {
    if (Number.isNaN(Date.parse(expires_at))) throw invalid("expires_at", "Input should be a valid datetime");
    if (!/(Z|[+-]\d\d:\d\d)$/.test(expires_at)) throw invalid("expires_at", "Input should have timezone info");
    if (Date.parse(expires_at) <= Date.now()) keepAnAdmin(world, row);
    row.expires_at = stamp(Date.parse(expires_at));
  }
  if (description !== undefined && description !== null) row.description = description;
  return ok(answerOf(row));
}

export const routes = {
  "GET /api/keys": (world, _, query) =>
    ok({ keys: world.keys.filter((key) => query.get("active_only") !== "true" || key.is_active).map(answerOf) }),
  "GET /api/keys/:id": (world, { id }) => ok(answerOf(find(world, id))),
  "POST /api/keys": (world, _, __, body) => create(world, body),
  "PATCH /api/keys/:id": (world, { id }, _, body) => update(world, id, body),
  "DELETE /api/keys/:id": (world, { id }) => {
    const row = find(world, id);
    keepAnAdmin(world, row);
    row.is_active = false;
    return ok({ id: Number(id), status: "revoked" });
  },
  "GET /api/permissions": () => ok({ permissions: PERMISSIONS, categories: CATEGORIES }),
};
