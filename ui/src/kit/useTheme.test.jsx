import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTheme } from "./useTheme.js";

let listeners;
let system;

beforeEach(() => {
  localStorage.clear();
  listeners = new Set();
  system = { matches: false, addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f) };
  vi.stubGlobal("matchMedia", () => system);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const setSystem = (light) =>
  act(() => {
    system.matches = light;
    listeners.forEach((listener) => listener());
  });

describe("useTheme", () => {
  it("follows the system until there is a choice", () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe("dark");
    setSystem(true);
    expect(result.current.theme).toBe("light");
    act(() => result.current.toggleTheme());
    expect(result.current.theme).toBe("dark");
    setSystem(false);
    setSystem(true);
    expect(result.current.theme).toBe("dark");
  });

  it("remembers the choice", () => {
    const first = renderHook(() => useTheme());
    act(() => first.result.current.setTheme("light"));
    first.unmount();
    expect(renderHook(() => useTheme()).result.current.theme).toBe("light");
  });

  it("ignores a saved value that is not a theme", () => {
    localStorage.setItem("seedpod_theme", "pink");
    expect(renderHook(() => useTheme()).result.current.theme).toBe("dark");
  });

  it("still works when storage is blocked", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    const { result } = renderHook(() => useTheme());
    act(() => result.current.setTheme("light"));
    expect(result.current.theme).toBe("light");
  });

  it("stops listening when it is unmounted", () => {
    const { unmount } = renderHook(() => useTheme());
    expect(listeners.size).toBe(1);
    act(() => unmount());
    expect(listeners.size).toBe(0);
  });
});
