/**
 * A made-up Seedpod API inside the vite dev server, with the shapes of `seedpod/api/routers/`.
 *
 * Any key logs in, and each key has a world of its own, so tests that run at the same time do not meet. A world lives in
 * memory until the server stops. `POST /demo/control` with the same key changes how it behaves; see `control` in
 * `world.js`.
 */
import { createWorld } from "./world.js";
import { ApiError } from "./respond.js";
import { answer, followLog } from "./routes.js";

const worlds = new Map();
function worldOf(key) {
  if (!worlds.has(key)) worlds.set(key, createWorld());
  return worlds.get(key);
}

async function bodyOf(req) {
  let text = "";
  for await (const chunk of req) text += chunk;
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(422, "The body is not JSON");
  }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(body === undefined ? "" : JSON.stringify(body));
}

function openStream(world, req, res) {
  const { fail } = world.faultsFor("GET", "/api/events/stream");
  if (fail) return send(res, fail.status, { detail: fail.detail });
  // As `has_permission` in `seedpod/api/permissions.py`.
  if (!["*", "events:stream"].some((scope) => world.permissions.includes(scope))) {
    return send(res, 403, { detail: "Insufficient permissions for operation: events:stream" });
  }
  if (world.streamDown) return send(res, 503, { detail: "The stream is down" });
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  res.write("retry: 200\n\n"); // the real server leaves this to the browser, which waits a few seconds
  world.streams.add(res);
  const beat = setInterval(() => world.write(res, "keepalive", {}), 30000);
  req.on("close", () => {
    clearInterval(beat);
    world.streams.delete(res);
  });
  return undefined;
}

function openLog(world, url, req, res) {
  const { fail } = world.faultsFor("GET", url.pathname);
  if (fail) return send(res, fail.status, { detail: fail.detail });
  const { key, lines } = followLog(world, url);
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const follower = { key, res, url: url.search };
  world.followers.add(follower);
  world.followed.push(url.search);
  world.frame(res, { type: "lines", lines });
  const beat = setInterval(() => world.frame(res, { type: "keepalive" }), 15000);
  res.on("close", () => {
    clearInterval(beat);
    world.followers.delete(follower);
  });
  return undefined;
}

async function handle(req, res) {
  const url = new URL(req.url, "http://demo");
  const key = req.headers.authorization?.replace(/^Bearer /, "") || url.searchParams.get("token");
  if (!key) throw new ApiError(401, "Invalid or expired API key");
  const world = worldOf(key);
  if (url.pathname === "/demo/control") {
    world.control(await bodyOf(req));
    return send(res, 200, { ok: true, followers: world.followers.size, followed: world.followed });
  }
  if (url.pathname === "/api/events/stream") return openStream(world, req, res);
  if (url.pathname.endsWith("/logs/follow")) return openLog(world, url, req, res);

  const { delay, fail } = world.faultsFor(req.method, url.pathname);
  if (delay) await new Promise((done) => setTimeout(done, delay));
  if (fail) throw new ApiError(fail.status, fail.detail);
  const { status = 200, body } = answer(world, req.method, url, req.method === "GET" ? {} : await bodyOf(req));
  // A key made here can log in, and has the permissions it was given.
  if (body?.api_key) worldOf(body.api_key).permissions = body.permissions;
  return send(res, status, body);
}

export const demoApi = () => ({
  name: "seedpod-demo-api",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (!/^\/(api|demo)\//.test(req.url) || /^\/demo\/[^?]*\.js/.test(req.url)) return next();
      return handle(req, res).catch((error) => {
        if (!error.status) console.error(error);
        send(res, error.status || 500, { detail: error.detail || String(error) });
      });
    });
  },
});
