import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { eventStore } from "../lib/event-store.js";

/** Many events in a second are drawn as one change. */
const BATCH_MS = 200;

/**
 * The events of this tab, newest first, with pause and clear. While paused, what is shown stays as it was and
 * `waiting` counts what has come since.
 */
export function useEventHistory(store = eventStore) {
  const [latest, setLatest] = useState(() => store.snapshot());
  const [frozen, setFrozen] = useState(null);
  const timer = useRef(null);

  useEffect(() => {
    const show = () => {
      timer.current = null;
      setLatest(store.snapshot());
    };
    const unsubscribe = store.subscribe(() => {
      timer.current ??= setTimeout(show, BATCH_MS);
    });
    show();
    return () => {
      unsubscribe();
      clearTimeout(timer.current);
      timer.current = null;
    };
  }, [store]);

  const pause = useCallback(() => setFrozen(store.snapshot()), [store]);
  const resume = useCallback(() => {
    setLatest(store.snapshot());
    setFrozen(null);
  }, [store]);
  const clear = useCallback(() => {
    store.clearEvents();
    setLatest(store.snapshot());
    setFrozen((old) => old && store.snapshot());
  }, [store]);

  const shown = frozen || latest;
  return {
    events: shown.events,
    dropped: shown.dropped,
    paused: Boolean(frozen),
    waiting: frozen ? latest.received - frozen.received : 0,
    pause,
    resume,
    clear,
  };
}
