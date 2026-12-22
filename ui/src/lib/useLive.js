import { useEffect, useState } from "preact/hooks";
import { sseClient } from "./sse-client.js";

/**
 * Whether live updates arrive (E5). After a lost connection the client says "connected", and "reconnected" as well only
 * when it had to open a new EventSource itself. So this looks at "connected" alone: the first one after a loss is the
 * return, and whatever is on screen must then be read again. "denied" is for a key that may not have them: nothing
 * returns then, until another key.
 */
export function createLive(client) {
  let state = "on";
  const watchers = new Set();
  const returns = new Set();
  const subscribe = (set, fn) => {
    set.add(fn);
    return () => set.delete(fn);
  };
  const change = (next) => {
    state = next;
    for (const fn of [...watchers]) fn();
  };
  client.on("disconnected", () => state === "on" && change("reconnecting"));
  client.on("denied", () => change("denied"));
  client.on("connected", () => {
    if (state === "on") return;
    change("on");
    for (const fn of [...returns]) fn();
  });
  return {
    state: () => state,
    watch: (fn) => subscribe(watchers, fn),
    onReturn: (fn) => subscribe(returns, fn),
    /** After log out: the connection was closed on purpose. */
    reset: () => change("on"),
  };
}

export const live = createLive(sseClient);

/** "on", "reconnecting" or "denied". */
export function useLive() {
  const [state, setState] = useState(live.state);
  useEffect(() => {
    const follow = () => setState(live.state());
    follow();
    return live.watch(follow);
  }, []);
  return state;
}
