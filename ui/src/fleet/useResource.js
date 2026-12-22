import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "../lib/api-client.js";
import { sseClient } from "../lib/sse-client.js";
import { live } from "./useLive.js";

const EMPTY = { url: null, data: null, error: null, asOf: null };

/**
 * One GET, kept up to date. With no `url` it does nothing.
 *
 *   const { data, error, loading, asOf, reload } = useResource(`/api/clusters/${id}`, {
 *     events: ["cluster_state_changed"],
 *     match: (event, data) => !data || event.cluster_id === data.id,
 *   });
 *
 * - It reads again on each of the `events` that `match` accepts (all of them without `match`; `event` is the `data` of
 *   the message), after a lost connection, and on `reload()`. Events that arrive during a read lead to one more read.
 * - `loading` is true only while there is nothing to show yet. A later read is silent (E2).
 * - `data` is the last good answer and `asOf` its time in ms. It stays when a later read fails (E4). `error` is then the
 *   failure, with the API's text as `message` and the HTTP `status`.
 * - An answer that arrives after a newer one is dropped. A change of `url` starts clean.
 */
export function useResource(url, { events = [], match } = {}) {
  const [state, setState] = useState(EMPTY);
  const now = state.url === url ? state : EMPTY; // in the render that brings a new url, the old answer is gone already
  const latest = useRef();
  latest.current = { match, data: now.data };
  const loadRef = useRef(null);
  const topics = events.join(" ");

  useEffect(() => {
    if (!url) return undefined;
    const abort = new AbortController();
    let sent = 0;
    let shown = 0;
    let running = 0;
    let again = false;

    const show = (turn, change) => {
      if (abort.signal.aborted || turn < shown) return;
      shown = turn;
      setState((old) => ({ ...(old.url === url ? old : EMPTY), url, ...change }));
    };
    const load = async () => {
      const turn = ++sent;
      running += 1;
      try {
        const data = await apiClient.request(url, { method: "GET", signal: abort.signal });
        show(turn, { data, error: null, asOf: Date.now() });
      } catch (error) {
        show(turn, { error });
      }
      running -= 1;
      if (again && !running && !abort.signal.aborted) {
        again = false;
        load();
      }
    };
    const onEvent = (message) => {
      const event = message?.data || message || {};
      if (latest.current.match && !latest.current.match(event, latest.current.data)) return;
      if (running) again = true;
      else load();
    };

    const names = topics.split(" ").filter(Boolean);
    for (const name of names) sseClient.on(name, onEvent);
    const stopWatching = live.onReturn(load);
    loadRef.current = load;
    load();
    return () => {
      abort.abort();
      loadRef.current = null;
      stopWatching();
      for (const name of names) sseClient.off(name, onEvent);
    };
  }, [url, topics]);

  const reload = useCallback(() => {
    setState((old) => (old.data === null ? { ...old, error: null } : old));
    return loadRef.current?.();
  }, []);

  return { data: now.data, error: now.error, asOf: now.asOf, loading: Boolean(url) && now.data === null && !now.error, reload };
}
