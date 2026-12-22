import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { eventStore } from "../lib/event-store.js";

/** Many events in a second are drawn as one change. */
const BATCH_MS = 200;

const pauses = new WeakMap(); // a store's pause: it outlives the page, so leaving and coming back keeps it

function freeze(store) {
  const pause = { frozen: store.snapshot() };
  const { resets } = store;
  // Cleared: the rows of the pause must not come back. Reset for another key: the pause ends.
  pause.stop = store.subscribe(() => {
    if (store.resets !== resets) {
      pause.stop();
      pauses.delete(store);
    } else if (!store.getEvents().length) pause.frozen = store.snapshot();
  });
  pauses.set(store, pause);
  return pause.frozen;
}

/**
 * The events of this tab, newest first, with pause and clear. While paused, what is shown stays as it was and
 * `waiting` counts what has come since.
 */
export function useEventHistory(store = eventStore) {
  const [latest, setLatest] = useState(() => store.snapshot());
  const [frozen, setFrozen] = useState(() => pauses.get(store)?.frozen ?? null);
  const timer = useRef(null);

  useEffect(() => {
    const show = () => {
      timer.current = null;
      setLatest(store.snapshot());
      setFrozen(pauses.get(store)?.frozen ?? null);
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

  const pause = useCallback(() => setFrozen(freeze(store)), [store]);
  const resume = useCallback(() => {
    pauses.get(store)?.stop();
    pauses.delete(store);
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
