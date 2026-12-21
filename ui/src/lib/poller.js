/**
 * The polling rule of `useMetrics` (DR-0063), with nothing in it that needs a browser: the clock, the page's
 * visibility and the request are all handed in. That is what lets a test show that a hidden tab does not poll,
 * that showing it again polls at once, and that two requests never run together.
 *
 * Rules:
 *   - It asks at once when it starts (if the page is visible), and again `seconds()` after each answer or failure.
 *   - A hidden page asks for nothing and has no timer. When it is shown again, it asks at once.
 *   - One request at a time. A call to `poke()` while one is running does nothing, and the next timer is set when
 *     that request ends, so a show-hide-show in quick succession cannot stack requests or timers.
 *   - `stop()` clears the timer and cancels the request in flight (through `abort`), and nothing it started can
 *     call `onResult` or `onError` afterwards.
 */
export function createPoller({
  request, // (signal) => Promise<data>; may reject
  onResult, // (data) => void
  onError, // (error) => void
  isVisible, // () => boolean
  setTimer, // (fn, ms) => handle
  clearTimer, // (handle) => void
  seconds, // () => number: the pause after a request, from the last answer
  createAbort = () => (typeof AbortController === "undefined" ? null : new AbortController()),
}) {
  let stopped = false;
  let inflight = false;
  let timer = null;
  let controller = null;

  const clear = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const run = async () => {
    clear();
    if (stopped || inflight || !isVisible()) return;
    inflight = true;
    controller = createAbort();
    try {
      const data = await request(controller ? controller.signal : undefined);
      if (!stopped) onResult(data);
    } catch (err) {
      if (!stopped) onError(err);
    } finally {
      inflight = false;
      controller = null;
      if (!stopped && isVisible()) timer = setTimer(run, seconds() * 1000);
    }
  };

  return {
    /** Ask now, unless a request is running or the page is hidden. */
    poke: run,
    /** The page was shown or hidden: show asks at once, hide drops the timer (a request in flight finishes). */
    visibilityChanged() {
      if (isVisible()) run();
      else clear();
    },
    stop() {
      stopped = true;
      clear();
      if (controller) controller.abort();
    },
    /** For tests: whether a request is running, and whether a timer is set. */
    state: () => ({ inflight, timer: timer !== null, stopped }),
  };
}
