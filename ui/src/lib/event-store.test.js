// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { apiClient } from "./api-client.js";
import { EventStore, MAX_EVENTS } from "./event-store.js";

function setup() {
  const listeners = {};
  const client = { on: (name, fn) => (listeners[name] ||= []).push(fn) };
  const send = (name, message) => (listeners[name] || []).forEach((fn) => fn(message));
  const store = new EventStore();
  store.initialize(client);
  return { store, send, listeners };
}

afterEach(() => apiClient.setToken(null));

describe("the event store", () => {
  it("keeps the newest first, with the data and the time of the message", () => {
    const { store, send, listeners } = setup();
    send("job_started", { type: "job_started", data: { run_id: "r" }, timestamp: "2026-12-22T10:00:00+00:00" });
    send("run_conflict", { data: { workflow: "deploy" } });
    expect(store.getEvents().map((event) => event.type)).toEqual(["run_conflict", "job_started"]);
    expect(store.getEvents()[1]).toMatchObject({ data: { run_id: "r" }, timestamp: "2026-12-22T10:00:00+00:00" });
    expect(listeners.keepalive).toBeUndefined();
  });

  it("counts what the limit drops, until it is cleared", () => {
    const { store, send } = setup();
    for (let i = 0; i < MAX_EVENTS + 3; i += 1) send("job_started", { data: {} });
    expect(store.snapshot()).toMatchObject({ dropped: 3, received: MAX_EVENTS + 3 });
    expect(store.getEvents()).toHaveLength(MAX_EVENTS);
    store.clearEvents();
    expect(store.snapshot()).toMatchObject({ dropped: 0, events: [], received: MAX_EVENTS + 3 });
  });

  it("marks each gap once, and not the first connection", () => {
    const { store, send } = setup();
    apiClient.setToken("key");
    send("connected");
    expect(store.getEvents()).toEqual([]);
    send("disconnected");
    send("disconnected");
    send("connected");
    send("connected");
    expect(store.getEvents().map((event) => event.type)).toEqual(["reconnected"]);
  });

  it("forgets the events at log out, so that the next key does not see them", () => {
    const { store, send } = setup();
    apiClient.setToken("key");
    send("connected");
    send("job_started", { data: {} });
    apiClient.setToken(null);
    send("disconnected");
    apiClient.setToken("other");
    send("connected");
    expect(store.getEvents()).toEqual([]);
  });
});
