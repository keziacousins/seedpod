/** The health of the demo API. `seed` is its data at the start of a world. */
import * as sample from "../src/gallery/sample.js";
import { ok } from "./respond.js";

export const seed = () => ({});

const ACTIVE_RUNS = ["pending", "running", "blocked", "compensating"];

export const routes = {
  "GET /api/health/detailed": (world) => {
    const health = world.fresh(sample.health);
    return ok({
      ...health,
      database: { connected: true, cluster_count: world.clusters.length, deployment_count: world.deployments.length, api_key_count: health.database.api_key_count },
      engine: { active_runs: world.workflows.filter((run) => ACTIVE_RUNS.includes(run.status)).length },
    });
  },
};
