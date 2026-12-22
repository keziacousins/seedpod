import { act, renderHook } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { useSend } from "./useSend.js";

describe("useSend", () => {
  it("sends once for two calls at the same moment, and hands on the answer", async () => {
    const done = vi.fn();
    const request = vi.fn(async () => "answer");
    const { result } = renderHook(() => useSend(done));
    await act(async () => {
      result.current.send(request);
      result.current.send(request);
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith("answer");
    expect(result.current.busy).toBe(true);
  });

  it("F4: keeps the text of a failure, and can send again", async () => {
    const done = vi.fn();
    const { result } = renderHook(() => useSend(done));
    await act(() => result.current.send(async () => Promise.reject(new Error("409: not now"))));
    expect(result.current).toMatchObject({ busy: false, error: "409: not now" });
    expect(done).not.toHaveBeenCalled();
    await act(() => result.current.send(async () => null));
    expect(result.current.error).toBe("");
    expect(done).toHaveBeenCalledTimes(1);
  });
});
