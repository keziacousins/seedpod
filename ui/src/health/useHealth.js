import { useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "../lib/api-client.js";
import { createPoller } from "../lib/poller.js";
import { live } from "../lib/useLive.js";

const SECONDS = 5;
const LIMIT_MS = 10000;

/** A request with no answer is a finding too, so it does not wait for ever. */
async function ask(signal) {
  const abort = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    abort.abort();
  }, LIMIT_MS);
  signal?.addEventListener("abort", () => abort.abort());
  try {
    return await apiClient.request("/api/health/detailed", { method: "GET", signal: abort.signal });
  } catch (error) {
    if (late) throw new Error(`No answer in ${LIMIT_MS / 1000} seconds`);
    if (!error.status) throw new Error("The server could not be reached");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** The health, read every 5 s while the tab is visible. `data` is the last good answer and `asOf` its time. */
export function useHealth() {
  const [state, setState] = useState({ data: null, error: null, asOf: null });
  const poller = useRef(null);

  useEffect(() => {
    const made = createPoller({
      request: ask,
      onResult: (data) => setState({ data, error: null, asOf: Date.now() }),
      onError: (error) => setState((old) => ({ ...old, error })),
      isVisible: () => document.visibilityState !== "hidden",
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle),
      seconds: () => SECONDS,
    });
    poller.current = made;
    const shown = () => made.visibilityChanged();
    document.addEventListener("visibilitychange", shown);
    const stopWatching = live.onReturn(() => made.poke());
    made.poke();
    return () => {
      stopWatching();
      document.removeEventListener("visibilitychange", shown);
      made.stop();
    };
  }, []);

  return { ...state, reload: () => poller.current?.poke() };
}
