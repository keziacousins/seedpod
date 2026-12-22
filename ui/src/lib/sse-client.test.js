// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sseClient } from "./sse-client.js";

let opened;
class FakeSource {
  static OPEN = 1;
  static CLOSED = 2;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    opened.push(this);
  }
  close() {
    this.readyState = 2;
  }
  fail(readyState = 2) {
    this.readyState = readyState;
    this.onerror();
  }
}

beforeEach(() => {
  opened = [];
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  sseClient.disconnect();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const answers = (environments, stream) =>
  fetch.mockImplementation(async (url) => new Response("", { status: url.includes("stream") ? stream : environments }));

it("leaves a dropped connection to the browser", async () => {
  sseClient.connect("key");
  opened[0].fail(0);
  await vi.advanceTimersByTimeAsync(60000);
  expect(fetch).not.toHaveBeenCalled();
  expect(opened).toHaveLength(1);
});

it("stops after a 403, and says that live updates are denied", async () => {
  const denied = vi.fn();
  sseClient.on("denied", denied);
  answers(200, 403);
  sseClient.connect("key");
  opened[0].fail();
  await vi.advanceTimersByTimeAsync(600000);
  expect(denied).toHaveBeenCalledTimes(1);
  expect(opened).toHaveLength(1);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/environments", "/api/events/stream?token=key"]);
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  sseClient.off("denied", denied);
});

it.each([
  ["the server is down", () => fetch.mockRejectedValue(new TypeError("Failed to fetch"))],
  ["a proxy answers 502", () => answers(502, 502)],
  ["everything is forbidden", () => answers(403, 403)],
  ["the stream answers 503", () => answers(200, 503)],
  ["the stream opens now", () => answers(200, 200)],
  ["no answer comes", () => fetch.mockImplementation((url, { signal }) => new Promise((_, fail) => signal.addEventListener("abort", fail)))],
])("tries again when %s", async (_, arrange) => {
  const denied = vi.fn();
  sseClient.on("denied", denied);
  arrange();
  sseClient.connect("key");
  opened[0].fail();
  await vi.advanceTimersByTimeAsync(11000);
  expect(opened).toHaveLength(2);
  expect(denied).not.toHaveBeenCalled();
  sseClient.off("denied", denied);
});

it("puts the key in no address when the key or the server is the trouble", async () => {
  answers(401, 401);
  sseClient.connect("key");
  opened[0].fail();
  await vi.advanceTimersByTimeAsync(0);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/environments"]);
});

it("does not reconnect with an old key after disconnect", async () => {
  sseClient.connect("old");
  opened[0].fail();
  await vi.advanceTimersByTimeAsync(0);
  sseClient.disconnect();
  await vi.advanceTimersByTimeAsync(60000);
  expect(opened).toHaveLength(1);
});

it("a new connection drops the pending one of the old key", async () => {
  sseClient.connect("old");
  opened[0].fail();
  await vi.advanceTimersByTimeAsync(0);
  sseClient.connect("new");
  await vi.advanceTimersByTimeAsync(60000);
  expect(opened.map((source) => source.url.split("token=")[1])).toEqual(["old", "new"]);
});

it("waits longer after each refusal", async () => {
  sseClient.connect("key");
  opened[0].fail();
  await vi.advanceTimersByTimeAsync(1000);
  opened[1].fail();
  await vi.advanceTimersByTimeAsync(1999);
  expect(opened).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(opened).toHaveLength(3);
});
