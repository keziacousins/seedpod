/** The secrets of the demo API, as `seedpod/api/routers/secrets.py` answers. Every value is made up. */
import * as sample from "../src/gallery/sample.js";
import { ApiError, invalid, ok } from "./respond.js";

// The names of `CryptoService`, with the project environment of the demo.
const ENVIRONMENTS = { local: "DEV", development: "DEV", ephemeral: "DEV", staging: "DEV", production: "PROD", "exampleco-dev": "DEV" };

const idOf = (environment, name) => `${environment}/${name}`;

export function seed() {
  const production = { ...sample.secrets[0], id: 5, key_name: "TLS_CERTIFICATE", environment: "production", key_class: "PROD" };
  const secrets = [...sample.secrets.map((row) => ({ ...row, key_class: "DEV" })), production];
  const secretValues = Object.fromEntries(
    secrets.map((row) => [idOf(row.environment, row.key_name), `example-value-of-${row.key_name.toLowerCase()}`]),
  );
  secretValues["production/TLS_CERTIFICATE"] = "-----BEGIN EXAMPLE-----\nnot a real certificate\n-----END EXAMPLE-----";
  return { secrets, secretValues };
}

function classOf(environment) {
  if (!Object.hasOwn(ENVIRONMENTS, environment)) {
    throw new ApiError(400, `crypto.key_class_for_environment: unknown environment '${environment}'`);
  }
  return ENVIRONMENTS[environment];
}

function find(world, environment, name) {
  // The real server's path cannot hold a "/", also not a coded one.
  if (name.includes("/")) throw new ApiError(404, "Not Found");
  classOf(environment);
  return world.secrets.find((row) => row.environment === environment && row.key_name === name);
}

export const routes = {
  "GET /api/secrets": (world, _, query) => {
    const environment = query.get("environment") || "local";
    const rows = world.secrets.filter((row) => row.environment === environment);
    return ok({ secrets: rows.sort((a, b) => a.key_name.localeCompare(b.key_name)) });
  },
  "POST /api/secrets": (world, _, __, { environment, key_name, value }) => {
    if (!key_name || key_name.length > 255) throw invalid("key_name", "String should have at least 1 character");
    if (!value) throw invalid("value", "String should have at least 1 character");
    const key_class = classOf(environment);
    const now = new Date().toISOString().replace("Z", "+00:00");
    const old = world.secrets.find((row) => row.environment === environment && row.key_name === key_name);
    if (old) old.updated_at = now;
    else world.secrets.push({ id: 100 + world.secrets.length, environment, key_name, key_class, created_at: now, updated_at: now });
    world.secretValues[idOf(environment, key_name)] = value;
    return { status: 201, body: { environment, key_name, status: "created" } };
  },
  "GET /api/secrets/:environment/:name/reveal": (world, { environment, name }) => {
    if (!find(world, environment, name)) throw new ApiError(404, idOf(environment, name));
    return ok({ environment, key_name: name, value: world.secretValues[idOf(environment, name)] });
  },
  "DELETE /api/secrets/:environment/:name": (world, { environment, name }) => {
    const row = find(world, environment, name);
    if (!row) throw new ApiError(404, `secret ${idOf(environment, name)} not found`);
    world.secrets.splice(world.secrets.indexOf(row), 1);
    delete world.secretValues[idOf(environment, name)];
    return ok({ environment, key_name: name, status: "deleted" });
  },
};
