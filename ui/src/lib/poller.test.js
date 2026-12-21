/**
 * The polling rule of `useMetrics` (DR-0063), with a manual clock, a visibility switch and requests that the
 * test settles by hand. No DOM.
 */

import { describe, expect, it } from "vitest";

import { createPoller } from "./poller";

function rig({ visible = true, seconds = 15 } = {}) {
  const r = {
    visible,
    requests: [], // { resolve, reject, signal }
    timers: [], // { fn, ms, cleared }
    results: [],
    errors: [],
    aborted: 0,
  };
  r.poller = createPoller({
    request: (signal) =>
      new Promise((resolve, reject) => {
        r.requests.push({ resolve, reject, signal });
      }),
    onResult: (d) => r.results.push(d),
    onError: (e) => r.errors.push(e),
    isVisible: () => r.visible,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      r.timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      t.cleared = true;
    },
    seconds: () => seconds,
    createAbort: () => {
      const signal = { aborted: false };
      return {
        signal,
        abort: () => {
          signal.aborted = true;
          r.aborted += 1;
        },
      };
    },
  });
  r.live = () => r.timers.filter((t) => !t.cleared);
  r.fire = async () => {
    const t = r.live().at(-1);
    t.cleared = true;
    await t.fn();
  };
  return r;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a visible page", () => {
  it("asks at once, then again after the pause, and not before", async () => {
    const r = rig();
    r.poller.poke();
    expect(r.requests).toHaveLength(1);
    r.requests[0].resolve({ n: 1 });
    await settle();
    expect(r.results).toEqual([{ n: 1 }]);
    expect(r.live().map((t) => t.ms)).toEqual([15000]);
    expect(r.requests).toHaveLength(1); // nothing until the timer fires
    r.fire();
    expect(r.requests).toHaveLength(2);
  });

  it("uses the pause that the last answer set", async () => {
    let pause = 15;
    const r = rig();
    r.poller = createPoller({
      request: () => Promise.resolve({}),
      onResult: () => {
        pause = 30;
      },
      onError: () => {},
      isVisible: () => true,
      setTimer: (fn, ms) => r.timers.push({ fn, ms }) && r.timers.at(-1),
      clearTimer: () => {},
      seconds: () => pause,
    });
    r.poller.poke();
    await settle();
    expect(r.timers.at(-1).ms).toBe(30000);
  });

  it("keeps polling after a failure, and reports it", async () => {
    const r = rig();
    r.poller.poke();
    r.requests[0].reject(new Error("503"));
    await settle();
    expect(r.errors.map((e) => e.message)).toEqual(["503"]);
    expect(r.live()).toHaveLength(1);
  });
});

describe("one request at a time", () => {
  it("a poke while a request runs does nothing", async () => {
    const r = rig();
    r.poller.poke();
    r.poller.poke();
    r.poller.visibilityChanged();
    r.poller.visibilityChanged();
    expect(r.requests).toHaveLength(1);
    expect(r.poller.state().inflight).toBe(true);
    r.requests[0].resolve({});
    await settle();
    expect(r.poller.state().inflight).toBe(false);
  });

  it("hide and show while a request runs leaves one request and one timer", async () => {
    const r = rig();
    r.poller.poke();
    r.visible = false;
    r.poller.visibilityChanged();
    r.visible = true;
    r.poller.visibilityChanged();
    expect(r.requests).toHaveLength(1);
    r.requests[0].resolve({});
    await settle();
    expect(r.requests).toHaveLength(1);
    expect(r.live()).toHaveLength(1);
  });

  it("a timer that fires while a request runs does not start a second", async () => {
    const r = rig();
    r.poller.poke();
    r.requests[0].resolve({});
    await settle();
    const due = r.timers.at(-1);
    due.fn(); // the timer fires: the second request starts
    expect(r.requests).toHaveLength(2);
    due.fn(); // the same timer fires again (a clock that repeats): still only one request
    r.poller.poke();
    expect(r.requests).toHaveLength(2);
  });
});

describe("a hidden page", () => {
  it("does not ask when it starts", () => {
    const r = rig({ visible: false });
    r.poller.poke();
    expect(r.requests).toHaveLength(0);
    expect(r.live()).toHaveLength(0);
  });

  it("drops its timer when it is hidden, and asks nothing while hidden", async () => {
    const r = rig();
    r.poller.poke();
    r.requests[0].resolve({});
    await settle();
    expect(r.live()).toHaveLength(1);
    r.visible = false;
    r.poller.visibilityChanged();
    expect(r.live()).toHaveLength(0);
    expect(r.requests).toHaveLength(1);
  });

  it("a timer that fires after the page was hidden does not ask", async () => {
    const r = rig();
    r.poller.poke();
    r.requests[0].resolve({});
    await settle();
    const late = r.timers.at(-1);
    r.visible = false;
    await late.fn(); // a timer that was already due when the page was hidden
    expect(r.requests).toHaveLength(1);
    expect(r.live().filter((t) => t !== late)).toHaveLength(0);
  });

  it("a request that ends while the page is hidden sets no timer", async () => {
    const r = rig();
    r.poller.poke();
    r.visible = false;
    r.poller.visibilityChanged();
    r.requests[0].resolve({ late: true });
    await settle();
    expect(r.results).toEqual([{ late: true }]); // the answer is still kept
    expect(r.live()).toHaveLength(0);
    expect(r.requests).toHaveLength(1);
  });

  it("asks at once when it is shown again", async () => {
    const r = rig();
    r.poller.poke();
    r.requests[0].resolve({});
    await settle();
    r.visible = false;
    r.poller.visibilityChanged();
    r.visible = true;
    r.poller.visibilityChanged();
    expect(r.requests).toHaveLength(2); // at once, not after a pause
    expect(r.live()).toHaveLength(0); // the old timer is gone; a new one comes with the answer
    r.requests[1].resolve({});
    await settle();
    expect(r.live()).toHaveLength(1);
  });
});

describe("stop", () => {
  it("clears the timer and cancels the request in flight", async () => {
    const r = rig();
    r.poller.poke();
    r.poller.stop();
    expect(r.aborted).toBe(1);
    expect(r.requests[0].signal.aborted).toBe(true);
    r.requests[0].resolve({ late: true });
    await settle();
    expect(r.results).toEqual([]); // nothing reaches the page after stop
    expect(r.live()).toHaveLength(0);
  });

  it("a failure after stop is not reported, and nothing is asked again", async () => {
    const r = rig();
    r.poller.poke();
    r.poller.stop();
    r.requests[0].reject(new Error("aborted"));
    await settle();
    expect(r.errors).toEqual([]);
    r.poller.visibilityChanged();
    r.poller.poke();
    expect(r.requests).toHaveLength(1);
  });

  it("clears a timer that was waiting", async () => {
    const r = rig();
    r.poller.poke();
    r.requests[0].resolve({});
    await settle();
    r.poller.stop();
    expect(r.live()).toHaveLength(0);
  });
});
