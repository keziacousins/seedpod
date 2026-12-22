import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "./api-client.js";
import { createFrameParser, createResume, withoutStamp } from "./log-follow.js";

/** The newest lines that are kept. */
export const KEEP = 20000;
const RESUME_TAIL = 1000; // asked for after a lost connection, so that it reaches back to what is shown
const QUIET_MS = 45000; // the server says something every 15 s: after three times that, the connection is dead
const HIDDEN_MS = 5000; // a browser has few connections to one server, and each follow holds one
// After a lost connection, when the tail that was asked for is taken to be over: so long after the start, or after
// its last batch, and at the latest.
const SETTLE_MS = 3000;
const SETTLE_AFTER_MS = 1000;
const SETTLE_AT_MOST_MS = 10000;
const MAX_WAIT_MS = 30000;

const EMPTY = { url: null, lines: [], first: 0, status: "connecting", error: null, asOf: null };

const withTail = (url, tail) => {
  const [path, query] = url.split("?");
  const params = new URLSearchParams(query);
  params.set("tail_lines", Math.max(tail, Number(params.get("tail_lines")) || 0));
  return `${path}?${params}`;
};

/**
 * Follows a log. With no `url` it does nothing. Returns `{lines, first, status, error, asOf, retry}`.
 *
 * `lines` is text, or `{note}` where lines are missing. `first` is how many went from the top. `status` is
 * "connecting", "live", "reconnecting", "ended" (the log is over) or "failed". `reason` says why it ended:
 * "log_ended" or "pod_gone". `retry` opens an ended or a refused one again, and keeps the lines. A lost connection
 * is opened again, after longer and longer waits, but not after a refusal. A tab that is hidden closes it after a few
 * seconds, and opens it when it is seen again.
 */
export function useLogFollow(url) {
  const [state, setState] = useState(EMPTY);
  const [turn, setTurn] = useState(0);
  const now = state.url === url ? state : EMPTY;
  // Outside the effect, so that "Try again" keeps the lines.
  const kept = useRef({ url: null });

  useEffect(() => {
    if (!url) return undefined;
    // `raw`: the lines as sent, and a `{note}` where lines are missing. A new connection is compared with them.
    // `shown`: the same, as shown.
    if (kept.current.url !== url) kept.current = { url, raw: [], shown: [], first: 0, asOf: null };
    const log = kept.current;
    let abort = null;
    let timer = null;
    let hidden = null;
    let paused = false;
    let over = false; // ended or refused: nothing opens it again
    let stopped = false;
    let attempts = 0;

    const show = (status, error = null, reason = null) => {
      over = status === "ended" || status === "failed";
      setState({ url, lines: log.shown.slice(), first: log.first, status, error, reason, asOf: log.asOf });
    };
    const add = (items) => {
      for (const item of items) {
        log.raw.push(item);
        log.shown.push(typeof item === "string" ? withoutStamp(item) : item);
      }
      const extra = log.shown.length - KEEP;
      if (extra > 0) {
        log.raw.splice(0, extra);
        log.shown.splice(0, extra);
        log.first += extra;
      }
    };
    const later = (error) => {
      show("reconnecting", error);
      timer = setTimeout(connect, Math.min(MAX_WAIT_MS, 1000 * 2 ** attempts++));
    };

    // The batch that a connection adds. New lines show that it works, so the next wait is short again.
    const take = (batch) => {
      if (!batch) return false;
      if (batch.gap) add([{ note: "Some lines may be missing here." }]);
      add(batch.lines);
      if (batch.lines.length) attempts = 0;
      show("live");
      return true;
    };

    async function connect() {
      clearTimeout(timer);
      const mine = (abort = new AbortController());
      const tail = Math.max(RESUME_TAIL, Number(new URLSearchParams(url.split("?")[1]).get("tail_lines")) || 0);
      const resume = log.raw.length ? createResume(log.raw, tail) : null;
      let quiet;
      let settle;
      let deadline;
      const heard = () => {
        clearTimeout(quiet);
        quiet = setTimeout(() => mine.abort("quiet"), QUIET_MS);
      };
      const lost = () => mine.signal.aborted && mine.signal.reason !== "quiet";
      // The tail is over: decide, and say that the log is live.
      const settled = () => {
        if (!take(resume.flush())) show("live");
      };
      const waitFor = (ms) => {
        clearTimeout(settle);
        settle = setTimeout(settled, Math.max(0, Math.min(ms, deadline - Date.now())));
      };
      try {
        heard();
        const response = await apiClient.open(resume ? withTail(url, tail) : url, { signal: mine.signal });
        // After a lost connection the log is live only when its new lines are known.
        if (resume) {
          deadline = Date.now() + SETTLE_AT_MOST_MS;
          waitFor(SETTLE_MS);
        } else show("live");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parse = createFrameParser();
        for (;;) {
          const { value, done } = await reader.read();
          if (done || lost()) break;
          heard();
          for (const frame of parse(decoder.decode(value, { stream: true }))) {
            log.asOf = Date.now();
            if (frame.type === "lines") {
              if (!take(resume ? resume.push(frame.lines) : { lines: frame.lines })) waitFor(SETTLE_AFTER_MS);
            } else if (frame.type === "keepalive") {
              attempts = 0;
              if (resume) take(resume.flush());
              show("live");
            } else if (frame.type === "skipped") {
              if (resume) take(resume.flush());
              const count = frame.count.toLocaleString("en-US");
              add([{ note: `${count} ${frame.count === 1 ? "line was" : "lines were"} skipped here.` }]);
              show("live");
            } else if (frame.type === "ended") {
              if (resume) take(resume.flush());
              mine.abort();
              if (frame.reason === "time_limit") connect();
              else show("ended", null, frame.reason);
              return;
            }
          }
        }
        if (lost()) return;
        // The server closed the body: what it sent is all there is of this tail.
        if (resume) take(resume.flush());
        later(null);
      } catch (error) {
        // A connection that broke may have sent part of its tail: the next one sends it again.
        if (lost() || stopped) return;
        // A refusal stays a refusal (E4). But a log that was followed, of a container that is just starting
        // again, is refused with 400 for a moment.
        const starting = error.status === 400 && log.raw.length && attempts < 5;
        if (error.status >= 400 && error.status < 500 && !starting) show("failed", error);
        else later(error.status ? error : null);
      } finally {
        clearTimeout(quiet);
        clearTimeout(settle);
      }
    }

    const onVisibility = () => {
      clearTimeout(hidden);
      if (document.visibilityState === "hidden") {
        hidden = setTimeout(() => {
          paused = !over && abort !== null && !abort.signal.aborted;
          if (!paused) return;
          clearTimeout(timer);
          abort.abort();
        }, HIDDEN_MS);
      } else if (paused) {
        paused = false;
        show("reconnecting");
        connect();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (log.raw.length) show("reconnecting");
    connect();
    onVisibility(); // a tab may open behind the one in front
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(timer);
      clearTimeout(hidden);
      abort?.abort();
    };
  }, [url, turn]);

  const retry = useCallback(() => setTurn((n) => n + 1), []);
  return { ...now, retry };
}
