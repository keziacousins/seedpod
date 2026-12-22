import { act, cleanup, renderHook, waitFor } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEEP, useLogFollow } from "./useLogFollow.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const frames = (...list) => list.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("");
const line = (n) => `2026-12-22T09:00:00.${String(n).padStart(9, "0")}Z line ${n}`;

/** Each call of `fetch` takes the next answer: a text for a body that stays open, or a status. */
function answers(...list) {
  const calls = [];
  vi.stubGlobal("fetch", async (url, { signal }) => {
    calls.push(url);
    const next = list.shift() ?? "";
    if (typeof next === "number") return new Response(JSON.stringify({ detail: "no" }), { status: next });
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(next));
        signal.addEventListener("abort", () => controller.error(signal.reason));
      },
    });
    return new Response(body);
  });
  return calls;
}

describe("useLogFollow", () => {
  it("keeps the newest lines only, and counts what went from the top", async () => {
    answers(frames({ type: "lines", lines: Array.from({ length: KEEP + 5 }, (_, i) => line(i)) }));
    const view = renderHook(() => useLogFollow("/logs/follow?tail_lines=100"));
    await waitFor(() => expect(view.result.current.lines).toHaveLength(KEEP));
    expect(view.result.current.first).toBe(5);
    expect(view.result.current.lines[0]).toBe("line 5");
  });

  it("does not try a refusal again by itself, and Try again opens it", async () => {
    const calls = answers(403, frames({ type: "lines", lines: [line(1)] }));
    const view = renderHook(() => useLogFollow("/logs/follow?tail_lines=100"));
    await waitFor(() => expect(view.result.current.status).toBe("failed"));
    expect(view.result.current.error.message).toBe("no");
    expect(calls).toHaveLength(1);
    await act(() => view.result.current.retry());
    await waitFor(() => expect(view.result.current.lines).toEqual(["line 1"]));
  });
});
