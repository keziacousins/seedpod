/** The secrets of the demo API. `seed` is their data at the start of a world, with the times of the sample data. */
import * as sample from "../src/gallery/sample.js";
import { ok } from "./respond.js";

export const seed = () => ({ secrets: sample.secrets });

export const routes = {
  "GET /api/secrets": (world, _, query) => ok({ secrets: world.secrets.filter((row) => row.environment === query.get("environment")) }),
};
