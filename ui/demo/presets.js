/** The presets of the demo API. `seed` is their data at the start of a world, with the times of the sample data. */
import * as sample from "../src/gallery/sample.js";
import { ok } from "./respond.js";

export const seed = () => ({ presets: sample.presets });

export const routes = {
  "GET /api/presets": (world) => ok({ presets: world.presets }),
  "GET /api/registry/profiles": () => ok({ profiles: sample.profiles }),
  "GET /api/registry/providers": () => ok({ providers: [{ name: "digitalocean", display_name: "DigitalOcean" }, { name: "tart", display_name: "Tart" }] }),
};
