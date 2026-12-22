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
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  sseClient.disconnect();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("says when the server refused the stream, and not when the connection dropped", () => {
  const refused = vi.fn();
  sseClient.on("refused", refused);
  sseClient.connect("key");
  opened[0].fail(0); // the browser tries again by itself
  expect(refused).not.toHaveBeenCalled();
  opened[0].fail();
  expect(refused).toHaveBeenCalledTimes(1);
  sseClient.off("refused", refused);
});

it("does not reconnect with an old key after disconnect", () => {
  sseClient.connect("old");
  opened[0].fail();
  sseClient.disconnect();
  vi.advanceTimersByTime(60000);
  expect(opened).toHaveLength(1);
});

it("a new connection drops the pending one of the old key", () => {
  sseClient.connect("old");
  opened[0].fail();
  sseClient.connect("new");
  vi.advanceTimersByTime(60000);
  expect(opened.map((source) => source.url.split("token=")[1])).toEqual(["old", "new"]);
});

it("waits longer after each refusal", () => {
  sseClient.connect("key");
  opened[0].fail();
  vi.advanceTimersByTime(1000);
  opened[1].fail();
  vi.advanceTimersByTime(1999);
  expect(opened).toHaveLength(2);
  vi.advanceTimersByTime(1);
  expect(opened).toHaveLength(3);
});
