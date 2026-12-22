import { useEffect, useState } from "preact/hooks";
import { sseClient } from "../lib/sse-client.js";

/**
 * Whether live updates arrive (E5). After a lost connection the client says "connected", and "reconnected" as well only
 * when it had to open a new EventSource itself. So this looks at "connected" alone: the first one after a loss is the
 * return, and whatever is on screen must then be read again.
 */
export function createLive(client) {
  let lost = false;
  const watchers = new Set();
  const returns = new Set();
  const subscribe = (set, fn) => {
    set.add(fn);
    return () => set.delete(fn);
  };
  const change = (next) => {
    lost = next;
    for (const fn of [...watchers]) fn();
  };
  client.on("disconnected", () => !lost && change(true));
  client.on("connected", () => {
    if (!lost) return;
    change(false);
    for (const fn of [...returns]) fn();
  });
  return {
    state: () => (lost ? "reconnecting" : "on"),
    watch: (fn) => subscribe(watchers, fn),
    onReturn: (fn) => subscribe(returns, fn),
    /** After log out: the connection was closed on purpose. */
    reset: () => change(false),
  };
}

export const live = createLive(sseClient);

/** "on" or "reconnecting", for the shell. */
export function useLive() {
  const [state, setState] = useState(live.state);
  useEffect(() => {
    const follow = () => setState(live.state());
    follow();
    return live.watch(follow);
  }, []);
  return state;
}
