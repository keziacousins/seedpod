// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { EventStore } from "../lib/event-store.js";
import { useEventHistory } from "./useEventHistory.js";

const paused = () => {
  const store = new EventStore();
  store.addEvent("job_started", { data: {} });
  const page = renderHook(() => useEventHistory(store));
  act(() => page.result.current.pause());
  return { store, page };
};
const open = (store) => renderHook(() => useEventHistory(store)).result.current;

describe("a pause", () => {
  it("is still there when the page is left and opened again", () => {
    const { store, page } = paused();
    page.unmount();
    store.addEvent("job_completed", { data: {} });
    expect(open(store)).toMatchObject({ paused: true, waiting: 1 });
    expect(open(store).events.map((event) => event.type)).toEqual(["job_started"]);
  });

  it("does not bring back rows that were cleared", () => {
    const { store, page } = paused();
    page.unmount();
    store.clearEvents();
    expect(open(store)).toMatchObject({ paused: true, events: [] });
  });

  it("ends for another key", () => {
    const { store, page } = paused();
    page.unmount();
    store.reset();
    expect(open(store)).toMatchObject({ paused: false, events: [] });
  });
});
