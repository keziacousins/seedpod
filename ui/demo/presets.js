/** The presets of the demo API. `seed` is their data at the start of a world, with the times of the sample data. */
import { randomUUID } from "node:crypto";
import * as sample from "../src/gallery/sample.js";
import { ApiError, found, invalid, ok } from "./respond.js";
import { iso } from "./world.js";

const HOUR = 3600000;

export const seed = () => ({ presets: sample.presets.map((preset) => ({ ...preset, id: String(preset.id) })) });

// As the shipped profiles name them: a repository has no organisation, and the server adds it.
const service = (name, repository, port, external = false) => ({ name, repository, port, external });
const profile = (name, description, services) => ({
  ...{ name, description, provider: "digitalocean", environment: "ephemeral", services },
});
export const PROFILES = [
  profile("exampleco-stack", "The whole stack.", [
    service("api", "exampleco-api", 8000),
    service("web", "exampleco-web", 3000),
    service("worker", "exampleco-worker", 0),
    service("keycloak", "keycloak", 8080),
    service("postgres", "postgres", 5432, true),
  ]),
  profile("exampleco-web-2", "One web service.", [
    service("web", "exampleco-web-2", 8000),
    service("worker", "exampleco-worker", 0),
    service("tailscale", "tailscale", 0, true),
  ]),
];
const PROVIDERS = [{ name: "digitalocean", display_name: "DigitalOcean" }, { name: "tart", display_name: "Tart" }];

const tag = (name, hours, mib) => ({ tag: name, size_bytes: mib * 1024 ** 2, pushed_at: iso(Date.now() - hours * HOUR) });
const tagsOf = (repository) =>
  ({
    "exampleco-api": [tag("main-1a2b3c4", 2, 212), tag("dev-9f8e7d6", 30, 210), tag("1.4.0", 200, 208)],
    "exampleco-web": [tag("main-5d6e7f8", 3, 96)],
    keycloak: [tag("26.0", 500, 430), tag("25.0", 2000, 420)],
  })[repository] || [];

function presetOf(world, id) {
  const row = world.presets.find((item) => item.id === id);
  if (!row) throw new ApiError(404, id);
  return row;
}

function profileOf(name) {
  const row = PROFILES.find((item) => item.name === name);
  if (!row) throw new ApiError(400, `deployment profile '${name}' not found`);
  return row;
}

function free(world, name, id) {
  if (world.presets.some((row) => row.name === name && row.id !== id)) {
    throw new ApiError(400, `preset named '${name}' already exists`);
  }
}

const FIELDS = ["name", "description", "profile_name", "service_overrides", "default_branch", "default_ttl_hours", "default_provider"];

/** As in the server, `null` changes nothing. */
function sent(body) {
  if (body.naming_strategy && Object.keys(body.naming_strategy).length) {
    throw invalid("naming_strategy", "Value error, naming_strategy is not supported");
  }
  if (body.name != null && (!body.name.trim() || body.name.trim().length > 100)) {
    throw invalid("name", "String should have 1 to 100 characters");
  }
  if (body.default_ttl_hours != null && !(body.default_ttl_hours >= 0 && body.default_ttl_hours <= 8760)) {
    throw invalid("default_ttl_hours", "Input should be from 0 to 8760");
  }
  return Object.fromEntries(FIELDS.filter((key) => body[key] !== null && body[key] !== undefined).map((key) => [key, body[key]]));
}

function create(world, body) {
  if (!body.name) throw invalid("name", "Field required");
  const environment = profileOf(body.profile_name).environment;
  free(world, body.name);
  const row = {
    ...{ id: randomUUID(), description: null, service_overrides: {}, default_branch: null, default_ttl_hours: null },
    ...{ default_provider: null, naming_strategy: null, created_by: "demo", created_at: iso(Date.now()), last_used_at: null, use_count: 0 },
    ...sent(body),
    environment,
  };
  world.presets.push(row);
  return row;
}

function change(world, id, body) {
  const next = sent(body);
  if (next.profile_name !== undefined) next.environment = profileOf(next.profile_name).environment;
  const row = presetOf(world, id);
  if (next.name !== undefined) free(world, next.name, id);
  return Object.assign(row, next);
}

/** As the server: the active cluster of this preset and branch takes it, else a new cluster is made. */
function deploy(world, id, body) {
  const preset = presetOf(world, id);
  const from = profileOf(preset.profile_name);
  const branch = body.branch || preset.default_branch || "main";
  const repository = `preset:${preset.name}`;
  const now = Date.now();
  preset.use_count += 1;
  preset.last_used_at = iso(now);

  let cluster = world.clusters.find(
    (row) => row.repository === repository && row.branch === branch && row.environment === preset.environment && row.status === "active",
  );
  const provider = body.provider_override || preset.default_provider || from.provider;
  if (!cluster) {
    const slug = `${preset.name}-${branch}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    cluster = {
      ...world.clusters[0],
      ...{ id: randomUUID(), slug: `preset-${slug}-${world.clusters.length}`, repository, branch, provider },
      ...{ environment: preset.environment, status: "provisioning", created_at: iso(now), updated_at: iso(now) },
      expires_at: iso(now + (body.ttl_hours || preset.default_ttl_hours || 24) * HOUR),
    };
    world.clusters.push(cluster);
    world.emit("cluster_state_changed", { cluster_id: cluster.id, old_status: "", new_status: "provisioning" });
  }

  const row = {
    ...world.deployments[0],
    ...{ deployment_id: randomUUID(), cluster_id: cluster.id, environment: preset.environment, status: "pending" },
    ...{ manifest_version: preset.profile_name, deployed_by: "api:demo", deployed_at: iso(now), updated_at: iso(now) },
    ...{ failure_reason: null, superseded_by: null, spec_ref: randomUUID(), resolved_images: {} },
    audit_history: [{ ...world.deployments[0].audit_history[0], triggering_repo: repository, triggering_branch: branch }],
  };
  world.deployments.unshift(row);
  world.emit("deployment_status_changed", { deployment_id: row.deployment_id, cluster_id: cluster.id, old_status: "new", new_status: "pending" });
  return {
    ...{ deployment_id: row.deployment_id, cluster_id: cluster.id, status: "queued", environment: preset.environment },
    ...{ provider, message: `Preset deployment: ${preset.name} (${preset.profile_name})` },
  };
}

export const routes = {
  "GET /api/presets": (world) => ok({ presets: world.presets }),
  "POST /api/presets": (world, _, __, body) => ({ status: 201, body: create(world, body) }),
  "GET /api/presets/:id": (world, { id }) => found(world.presets, id),
  "PUT /api/presets/:id": (world, { id }, _, body) => ok(change(world, id, body)),
  "DELETE /api/presets/:id": (world, { id }) => {
    world.presets.splice(world.presets.indexOf(presetOf(world, id)), 1);
    return { status: 204 };
  },
  "POST /api/presets/:id/deploy": (world, { id }, _, body) => ok(deploy(world, id, body)),
  "GET /api/registry/profiles": () => ok({ profiles: PROFILES }),
  "GET /api/registry/providers": () => ok({ providers: PROVIDERS }),
  "GET /api/registry/tags/:repository": (world, { repository }) => ok({ repository, tags: tagsOf(repository) }),
};
