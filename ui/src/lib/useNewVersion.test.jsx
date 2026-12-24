import { act, cleanup, renderHook, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sseClient } from "./sse-client.js";
import { live } from "./useLive.js";
import { useNewVersion } from "./useNewVersion.js";

const pageWith = (src) => `<!doctype html><html><head><script type="module" crossorigin src="${src}"></script></head></html>`;
let served;
let ok;

beforeEach(() => {
  [served, ok] = ["/assets/index-one.js", true];
  document.head.innerHTML = '<script type="module" src="/assets/index-one.js"></script>';
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, text: async () => pageWith(served) })));
});
afterEach(() => {
  cleanup();
  live.reset();
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
});

const settle = () => act(async () => {});

describe("useNewVersion", () => {
  it("is false for the page that the server has, and asks past the browser's copy", async () => {
    const { result } = renderHook(() => useNewVersion());
    await settle();
    expect(result.current).toBe(false);
    expect(fetch).toHaveBeenCalledWith("/", { cache: "no-store" });
  });

  it("is true at once for an old copy", async () => {
    served = "/assets/index-two.js";
    const { result } = renderHook(() => useNewVersion());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("asks again when live updates return, and when the page is looked at", async () => {
    const { result } = renderHook(() => useNewVersion());
    await settle();
    served = "/assets/index-two.js";
    await act(async () => {
      sseClient.emit("disconnected");
      sseClient.emit("connected");
    });
    await waitFor(() => expect(result.current).toBe(true));
    served = "/assets/index-one.js"; // an upgrade that was taken back
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(result.current).toBe(false));
  });

  it("says nothing without a clear answer", async () => {
    const { result } = renderHook(() => useNewVersion());
    await settle();
    ok = false;
    served = "/assets/index-two.js";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    fetch.mockRejectedValueOnce(new Error("offline"));
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(result.current).toBe(false);
  });

  it("does not ask from a page that was not built", async () => {
    document.head.innerHTML = '<script type="module" src="/src/main.jsx"></script>';
    renderHook(() => useNewVersion());
    await settle();
    expect(fetch).not.toHaveBeenCalled();
  });
});
