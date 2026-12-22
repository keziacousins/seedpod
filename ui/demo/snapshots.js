/** The snapshots of the demo API. `seed` is their data at the start of a world, with the times of the sample data. */
import * as sample from "../src/gallery/sample.js";
import { clusterOf } from "./clusters.js";
import { ApiError, found, ok } from "./respond.js";
import { iso } from "./world.js";

const HOUR = 3600000;
const MIB = 1024 ** 2;

const database = (service_name, name, size_bytes, persistence_type = "postgres") => ({
  ...{ service_name, persistence_type, database: name, size_bytes },
});

/** One of a cluster that is gone, made before its time ran out, with a size the row does not have. */
const orphan = {
  ...sample.snapshots[0],
  ...{ id: "s4", name: "auto-pr-209-2026-12-18", description: "Auto-snapshot before unattended destroy (profile=exampleco-web-2)" },
  ...{ source_cluster_id: "0ab7741e", source_cluster_slug: "pr-209", branch: "feat/cart", deployment_profile: "exampleco-web-2" },
  ...{ services: [database("postgres", "exampleco", 96 * MIB), database("search", "catalog", null, "opensearch")] },
  ...{ total_size_bytes: 96 * MIB, is_auto: true, created_by: "system:timer:ttl" },
  created_at: new Date(Date.parse(sample.NOW) - 96 * HOUR).toISOString().replace("Z", "+00:00"),
};

export const seed = () => ({ snapshots: [...sample.snapshots, orphan], restores: [] });

export function addSnapshot(world, cluster, name, description, is_auto = false) {
  let n = world.snapshots.length + 1;
  while (world.snapshots.some((row) => row.id === `s${n}`)) n += 1;
  const row = {
    ...{ id: `s${n}`, name, description, is_auto, branch: cluster.branch, created_by: is_auto ? "system:pre-destroy" : "demo" },
    ...{ source_cluster_id: cluster.id, source_cluster_slug: cluster.slug, created_at: iso(Date.now()) },
    deployment_profile: cluster.provider_config.deployment_profile,
    services: [database("postgres", "exampleco", 412 * MIB)],
    total_size_bytes: 412 * MIB,
  };
  world.snapshots.unshift(row);
  return row;
}

// The one profile of the demo with databases. A cluster of another profile cannot give or take a snapshot.
const DATABASES = { "exampleco-stack": ["postgres", "keycloak"] };
const databasesOf = (cluster) => DATABASES[cluster.provider_config.deployment_profile] || [];

const detail = (row) => ({ ...row, storage_path: `/var/lib/seedpod/snapshots/${row.id}` });

function snapshotOf(world, id) {
  return found(world.snapshots, id).body;
}

function createSnapshot(world, { cluster_id, name, description = null }) {
  const cluster = clusterOf(world, cluster_id);
  if (cluster.status !== "active") {
    throw new ApiError(400, `cannot snapshot cluster in '${cluster.status}' state; cluster must be active`);
  }
  if (!databasesOf(cluster).length) {
    const profile = cluster.provider_config.deployment_profile;
    throw new ApiError(400, `snapshot of cluster ${cluster.id} failed: profile '${profile}' has no persistable services`);
  }
  return detail(addSnapshot(world, cluster, name, description));
}

// The types that need no command from the profile. No profile of the demo has one.
const COMMANDS = ["postgres", "mysql"];

/**
 * As in the server: the cluster must be active, a database with no restore command is refused, a service with no running pod fails and the others go on, and the answer of a
 * failed restore is 200. A test names the pods that are missing with `demo_missing_pods` on the cluster.
 */
function restore(world, id, { cluster_id, services }) {
  const cluster = clusterOf(world, cluster_id);
  const snapshot = snapshotOf(world, id);
  if (cluster.status !== "active") {
    throw new ApiError(409, `cannot restore into cluster ${cluster.id}: it is ${cluster.status}, and must be active`);
  }
  const missing = snapshot.services.map((s) => s.service_name).filter((name) => !databasesOf(cluster).includes(name));
  if (missing.length) {
    throw new ApiError(
      400,
      `Target profile '${cluster.provider_config.deployment_profile}' missing persistence config for: ${missing.sort().join(", ")}. Snapshot from profile '${snapshot.deployment_profile}'.`,
    );
  }
  const wanted = snapshot.services.map((s) => s.service_name).filter((name) => !services?.length || services.includes(name));
  const without = snapshot.services.filter((s) => wanted.includes(s.service_name) && !COMMANDS.includes(s.persistence_type));
  if (without.length) {
    const names = without.map((s) => s.service_name).join(", ");
    throw new ApiError(400, `no restore command for: ${names}. Add restore_command to the target's profile, or choose the other databases.`);
  }
  const services_failed = wanted.filter((name) => cluster.demo_missing_pods?.includes(name));
  const services_restored = wanted.filter((name) => !services_failed.includes(name));
  const success = !services_failed.length;
  world.restores.unshift({
    cluster_id,
    ...{ id: `r${world.restores.length + 1}`, snapshot_name: snapshot.name, snapshot_id: id, snapshot_branch: snapshot.branch },
    ...{ status: success ? "succeeded" : "failed", services_completed: services_restored.length },
    ...{ services_total: snapshot.services.length, initiated_by: "api:demo", started_at: iso(Date.now()) },
  });
  world.emit("snapshot_restore_completed", { cluster_id, snapshot_id: id, status: success ? "completed" : "failed" });
  return { success, services_restored, services_failed, error: null };
}

function remove(world, id) {
  world.snapshots.splice(world.snapshots.indexOf(snapshotOf(world, id)), 1);
  return { status: 204 };
}

const restoreHistory = (world, id) => {
  const seeded =
    clusterOf(world, id).slug !== "dev-stack"
      ? []
      : [
          {
            ...{ id: "1177", snapshot_name: "dev-seed", snapshot_id: "s2", snapshot_branch: "main", status: "succeeded" },
            ...{ services_completed: 1, services_total: 1, initiated_by: "api:demo", started_at: iso(Date.now() - 26 * HOUR) },
          },
        ];
  return [...world.restores.filter((row) => row.cluster_id === id).map(({ cluster_id, ...row }) => row), ...seeded];
};

export const routes = {
  "GET /api/snapshots": (world) => ok({ snapshots: world.snapshots }),
  "POST /api/snapshots": (world, _, __, body) => ({ status: 201, body: createSnapshot(world, body) }),
  "GET /api/snapshots/clusters/:id/restore-history": (world, { id }) =>
    // As in the server, the name of a cluster finds nothing here: only its ID does.
    ok({ restore_history: world.clusters.some((row) => row.id === id) ? restoreHistory(world, id) : [] }),
  "GET /api/snapshots/:id": (world, { id }) => ok(detail(snapshotOf(world, id))),
  "POST /api/snapshots/:id/restore": (world, { id }, _, body) => ok(restore(world, id, body)),
  "DELETE /api/snapshots/:id": (world, { id }) => remove(world, id),
};
