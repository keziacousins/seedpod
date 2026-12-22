/** The health of the demo API. `seed` is its data at the start of a world. */
import * as sample from "../src/gallery/sample.js";
import { ok } from "./respond.js";

export const seed = () => ({});

export const routes = {
  "GET /api/health/detailed": (world) => ok(world.fresh(sample.health)),
};
