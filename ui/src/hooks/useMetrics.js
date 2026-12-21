import { useEffect, useState } from "preact/hooks";
import { apiClient } from "../lib/api-client";
import { pollSeconds } from "../lib/metrics";

/**
 * Poll `GET /api/metrics` (DR-0063) for one page.
 *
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
    let cancelled = false;
    let inflight = false;
    let timer = null;
    let controller = null;
    let seconds = pollSeconds(null);

    const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const run = async () => {
      clear();
      if (cancelled || inflight || !visible()) return;
      inflight = true;
      controller = new AbortController();
      try {
        const data = await apiClient.request(url, { method: "GET", signal: controller.signal });
        if (cancelled) return;
        seconds = pollSeconds(data);
        setState({ data, error: null, loading: false, lastOkAt: Date.now() });
      } catch (err) {
        if (cancelled) return;
        setState((old) => ({ ...old, error: err.message || String(err), loading: false }));
      } finally {
        inflight = false;
        controller = null;
        if (!cancelled && visible()) timer = setTimeout(run, seconds * 1000);
      }
    };

    const onVisibility = () => {
      if (visible()) run();
      else clear();
    };

    setState({ data: null, error: null, loading: true, lastOkAt: null });
    document.addEventListener("visibilitychange", onVisibility);
    run();
    return () => {
      cancelled = true;
      clear();
      document.removeEventListener("visibilitychange", onVisibility);
      if (controller) controller.abort();
    };
  }, [url]);

  return { ...state, intervalSeconds: pollSeconds(state.data) };
}
