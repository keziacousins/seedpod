/** The API keys of the demo API. `seed` is their data at the start of a world, with the times of the sample data. */
import * as sample from "../src/gallery/sample.js";
import { found, ok } from "./respond.js";

export const seed = () => ({ keys: sample.keys });

export const routes = {
  "GET /api/keys": (world) => ok({ keys: world.keys }),
  "GET /api/keys/:id": (world, { id }) => found(world.keys, id),
  "GET /api/permissions": () => ok({ permissions: sample.permissions, categories: {} }),
};
