/** The snapshots of the demo API. `seed` is their data at the start of a world, with the times of the sample data. */
import * as sample from "../src/gallery/sample.js";
import { clusterOf } from "./clusters.js";
import { ApiError, found, ok } from "./respond.js";
import { iso } from "./world.js";

const HOUR = 3600000;

export const seed = () => ({ snapshots: sample.snapshots });

export function addSnapshot(world, cluster, name, description, is_auto = false) {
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

export const routes = {
  "GET /api/snapshots": (world) => ok({ snapshots: world.snapshots }),
  "POST /api/snapshots": (world, _, __, body) => ({ status: 201, body: createSnapshot(world, body) }),
  "GET /api/snapshots/clusters/:id/restore-history": (world, { id }) =>
    // As in the server, the name of a cluster finds nothing here: only its ID does.
    ok({ restore_history: world.clusters.some((row) => row.id === id) ? restoreHistory(world, id) : [] }),
  "GET /api/snapshots/:id": (world, { id }) => found(world.snapshots, id),
};
