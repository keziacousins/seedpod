import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sseClient } from "./sse-client.js";
import { live, useLive } from "./useLive.js";
import { useResource } from "./useResource.js";

/** Stands in for the browser's EventSource. `sseClient` is the real one. */
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static last = null;
  constructor() {
    this.readyState = FakeSource.CONNECTING;
    FakeSource.last = this;
  }
  open() {
    this.readyState = FakeSource.OPEN;
    this.onopen();
  }
  fail(readyState) {
    this.readyState = readyState;
    this.onerror();
  }
  close() {
    this.readyState = FakeSource.CLOSED;
  }
}

/** Requests wait here until a test answers them. */
let requests;
const answer = (n, body, status = 200) =>
  act(async () => {
    requests[n].resolve(new Response(JSON.stringify(body), { status }));
    await vi.advanceTimersByTimeAsync(0);
  });
const emit = (type, data) => act(async () => FakeSource.last.onmessage({ data: JSON.stringify({ type, data }) }));

beforeEach(() => {
  vi.useFakeTimers({ now: 1000000 });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("EventSource", FakeSource);
  requests = [];
  vi.stubGlobal("fetch", (url, { signal }) => new Promise((resolve, reject) => {
    requests.push({ url, resolve, reject, signal });
    signal?.addEventListener("abort", () => reject(new Error("aborted")));
  }));
  sseClient.connect("key");
  FakeSource.last.open();
});
afterEach(() => {
  sseClient.disconnect();
  live.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const mount = (url = "/api/a", options) =>
  renderHook((props) => useResource(props.url, props.options), { initialProps: { url, options } });

describe("useResource", () => {
  it("with `every`, reads again that long after each answer, also a failed one, and not while the page is hidden", async () => {
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const pass = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
    const turn = (to) => {
      hidden = to;
      return act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    };
    const { unmount } = mount("/api/a", { every: 15 });
    await pass(60000);
    expect(requests).toHaveLength(1); // not while a read is under way
    await answer(0, { n: 1 });
    await pass(14000);
    expect(requests).toHaveLength(1);
    await pass(1000);
    expect(requests).toHaveLength(2);
    await answer(1, { detail: "no" }, 500);
    await pass(15000);
    expect(requests).toHaveLength(3);
    await answer(2, { n: 2 });
    await turn(true);
    await pass(60000);
    expect(requests).toHaveLength(3);
    await turn(false);
    expect(requests).toHaveLength(4);
    await answer(3, { n: 3 });
    unmount();
    await pass(60000);
    expect(requests).toHaveLength(4);
  });

  it("loads once, and says when", async () => {
    const { result } = mount();
    expect(result.current).toMatchObject({ data: null, error: null, loading: true, asOf: null });
    await answer(0, { n: 1 });
    expect(result.current).toMatchObject({ data: { n: 1 }, error: null, loading: false, asOf: 1000000 });
    await act(() => vi.advanceTimersByTimeAsync(600000));
    expect(requests).toHaveLength(1);
  });

  it("does nothing without a url", () => {
    const { result } = mount(null);
    expect(result.current).toMatchObject({ data: null, loading: false });
    expect(requests).toHaveLength(0);
  });

  it("E2: an event reads again, silently, and only if it matches", async () => {
    const { result } = mount("/api/a", { events: ["changed"], match: (event, data) => event.id === data?.id });
    await answer(0, { id: 7, n: 1 });
    await emit("other", { id: 7 });
    await emit("changed", { id: 8 });
    expect(requests).toHaveLength(1);
    await emit("changed", { id: 7 });
    expect(requests).toHaveLength(2);
    expect(result.current).toMatchObject({ data: { n: 1 }, loading: false });
    await answer(1, { id: 7, n: 2 });
    expect(result.current.data.n).toBe(2);
  });

  it("a burst of events during a read leads to one more read", async () => {
    mount("/api/a", { events: ["changed"] });
    for (let i = 0; i < 5; i += 1) await emit("changed", {});
    expect(requests).toHaveLength(1);
    await answer(0, {});
    expect(requests).toHaveLength(2);
    await answer(1, {});
    expect(requests).toHaveLength(2);
  });

  it("E4: a failure keeps the last good answer, with the API's text and its status", async () => {
    const { result } = mount();
    await answer(0, { n: 1 });
    vi.setSystemTime(2000000);
    act(() => void result.current.reload());
    await answer(1, { detail: "the database is locked" }, 503);
    expect(result.current).toMatchObject({ data: { n: 1 }, asOf: 1000000, loading: false });
    expect(result.current.error).toMatchObject({ message: "the database is locked", status: 503 });
    act(() => void result.current.reload());
    await answer(2, { n: 2 });
    expect(result.current).toMatchObject({ data: { n: 2 }, error: null });
  });

  it("trying again with nothing on screen is a first load", async () => {
    const { result } = mount();
    await answer(0, { detail: "no" }, 404);
    expect(result.current).toMatchObject({ loading: false, data: null });
    act(() => void result.current.reload());
    expect(result.current).toMatchObject({ loading: true, error: null });
  });

  it("ignores an answer that arrives after a newer one", async () => {
    const { result } = mount();
    act(() => void result.current.reload());
    await answer(1, { n: "new" });
    await answer(0, { n: "old" });
    expect(result.current.data.n).toBe("new");
  });

  it("a change of url starts clean and cancels the old request", async () => {
    const { result, rerender } = mount("/api/a");
    await answer(0, { n: 1 });
    act(() => void result.current.reload());
    rerender({ url: "/api/b" });
    expect(result.current).toMatchObject({ data: null, loading: true, asOf: null });
    expect(requests[1].signal.aborted).toBe(true);
    await answer(2, { n: 2 });
    expect(requests[2].url).toBe("/api/b");
    expect(result.current.data.n).toBe(2);
  });

  it("stops listening when it goes", async () => {
    const { unmount } = mount("/api/a", { events: ["changed"] });
    await answer(0, {});
    act(unmount); // Preact runs the cleanup of an effect after the paint
    await emit("changed", {});
    expect(requests).toHaveLength(1);
  });
});

describe("E5: a lost connection", () => {
  it("the browser's own retry gives no `reconnected`, and still the data is read again, once", async () => {
    const { result } = renderHook(() => [useLive(), useResource("/api/a")]);
    await answer(0, {});
    expect(result.current[0]).toBe("on");
    act(() => FakeSource.last.fail(FakeSource.CONNECTING));
    act(() => FakeSource.last.fail(FakeSource.CONNECTING));
    expect(result.current[0]).toBe("reconnecting");
    expect(requests).toHaveLength(1);
    act(() => FakeSource.last.open());
    expect(result.current[0]).toBe("on");
    expect(requests).toHaveLength(2);
  });

  it("the client's own reconnect also reads again once", async () => {
    const { result } = renderHook(() => [useLive(), useResource("/api/a")]);
    await answer(0, {});
    const refused = FakeSource.last;
    act(() => refused.fail(FakeSource.CLOSED));
    await answer(1, {}); // the client asks why: the key is good,
    await answer(2, {}, 503); // and the stream is not there yet
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(result.current[0]).toBe("reconnecting");
    expect(FakeSource.last).not.toBe(refused);
    act(() => FakeSource.last.open());
    expect(result.current[0]).toBe("on");
    expect(requests.filter(({ url }) => url === "/api/a")).toHaveLength(2);
  });

  it("the first connection is not a return", async () => {
    sseClient.disconnect();
    live.reset();
    mount();
    sseClient.connect("key");
    act(() => FakeSource.last.open());
    expect(requests).toHaveLength(1);
  });
});
