import { useEffect, useState } from "preact/hooks";
import { apiClient } from "../lib/api-client";
import { pollSeconds } from "../lib/metrics";
import { createPoller } from "../lib/poller";

/**
 * Poll `GET /api/metrics` (DR-0063) for one page.
 *
 * The rule (visible only, one request at a time) is `createPoller` in `lib/poller.js`, which has tests.
 * `url` is built by `metricsUrl()`. The hook asks at once, then again after `interval_seconds` (15 s if the
 * answer does not say), and only while the page is visible: a hidden tab asks for nothing, and asks at once
 * when it is shown again. One request is in flight at a time, and unmounting cancels it.
 *
 * It keeps the last good answer when a refresh fails, and says so: `error` is the failure and `lastOkAt` is
 * when `data` was fetched, so a page can show old figures as old. It does not use the SSE hub: the server
 * does not publish metrics there (DR-0063 decision 7).
 *
 * Returns `{ data, error, loading, lastOkAt, intervalSeconds }`.
 */
export function useMetrics(url) {
  const [state, setState] = useState({ data: null, error: null, loading: true, lastOkAt: null });

  useEffect(() => {
    let seconds = pollSeconds(null);
    const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
    const poller = createPoller({
      request: (signal) => apiClient.request(url, { method: "GET", signal }),
      onResult: (data) => {
        seconds = pollSeconds(data);
        setState({ data, error: null, loading: false, lastOkAt: Date.now() });
      },
      onError: (err) => setState((old) => ({ ...old, error: err.message || String(err), loading: false })),
      isVisible: visible,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle),
      seconds: () => seconds,
    });
    const onVisibility = () => poller.visibilityChanged();

    setState({ data: null, error: null, loading: true, lastOkAt: null });
    document.addEventListener("visibilitychange", onVisibility);
    poller.poke();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      poller.stop();
    };
  }, [url]);

  return { ...state, intervalSeconds: pollSeconds(state.data) };
}
