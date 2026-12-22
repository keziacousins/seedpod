/**
 * Keeps the page where it is while something would be lost by leaving it.
 *
 * preact-router listens for `popstate` from its first mount, and renders before a listener that is added later runs. So
 * the one listener here is added when this module loads: `app.jsx` imports it first. The entries of the history are
 * numbered, so that a blocked move, however long, is taken back with `history.go`: the address, the history and the
 * page then agree, and nothing is lost from Forward.
 */
import { useEffect, useLayoutEffect, useState } from "preact/hooks";

/** A blocked move is taken back once no further one has come for this long. */
const SETTLE_MS = 50;
const { history } = window;
const pushState = history.pushState;
const replaceState = history.replaceState;
const numbered = (state, spAt) => ({ ...state, spAt });

let position = history.state?.spAt ?? 0; // the entry that the page shows
let blocked = null; // set while held: called for each blocked move
let away = false; // the history is on another entry than the page, until it is back
let timer;
const waiting = [];

history.pushState = (state, title, url) => {
  pushState.call(history, numbered(state, position + 1), title, url);
  position += 1;
};
history.replaceState = (state, title, url) => replaceState.call(history, numbered(state, position), title, url);
replaceState.call(history, numbered(history.state, position), "");

function arrive() {
  away = false;
  waiting.splice(0).forEach((then) => then());
}

window.addEventListener(
  "popstate",
  (event) => {
    let entry = history.state?.spAt;
    if (entry === undefined) {
      // A link to a place in the page makes an entry of its own, after this one.
      entry = position + 1;
      replaceState.call(history, numbered(history.state, entry), "");
    }
    if (!blocked && !away) {
      position = entry;
      return;
    }
    event.stopImmediatePropagation(); // the router does not hear of it
    clearTimeout(timer);
    if (entry === position) {
      arrive();
      return;
    }
    away = true;
    timer = setTimeout(() => {
      const steps = position - history.state.spAt;
      if (steps) history.go(steps);
      else arrive(); // `go(0)` would load the page again
    }, SETTLE_MS);
    blocked?.();
  },
  true,
);

/** Calls `then` once the history is on the entry that the page shows: now, or after a blocked move is taken back. */
export function whenBack(then) {
  if (away) waiting.push(then);
  else then();
}

const freed = new Set();

/** Calls `then` once nothing would be lost by leaving: now, or when the lock ends. */
export function whenFree(then) {
  if (blocked) freed.add(then);
  else then();
}

/**
 * While `locked`: Back and Forward change nothing and set `asking`; the nav and the breadcrumb, which are beside the
 * dimmed stage, do nothing; and the browser asks before the tab is closed or loaded again. `ask` puts the same question
 * for another way out, and `stay` takes it away.
 */
export function useLeaveGuard(locked) {
  const [asking, setAsking] = useState(false);
  useLayoutEffect(() => {
    if (!locked) return undefined;
    blocked = () => setAsking(true);
    const unload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const beside = [...document.querySelectorAll(".sp-nav, .sp-top")];
    for (const element of beside) element.inert = true;
    window.addEventListener("beforeunload", unload);
    return () => {
      blocked = null;
      for (const element of beside) element.inert = false;
      window.removeEventListener("beforeunload", unload);
      queueMicrotask(() => {
        if (blocked) return;
        for (const then of freed) then();
        freed.clear();
      });
    };
  }, [locked]);
  // A question does not outlive what it was asked about.
  useEffect(() => {
    if (!locked) setAsking(false);
  }, [locked]);

  return { asking, ask: () => setAsking(true), stay: () => setAsking(false) };
}
