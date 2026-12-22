import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "./api-client.js";
import { createFrameParser, createResume, splitStamp } from "./log-follow.js";

/** The newest lines that are kept. */
export const KEEP = 20000;
const RESUME_TAIL = 1000; // asked for after a lost connection, so that it reaches back to what is shown
const QUIET_MS = 45000; // the server says something every 15 s: after three times that, the connection is dead
const HIDDEN_MS = 60000;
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
 * "connecting", "live", "reconnecting", "ended" (the log is over) or "failed" (`retry` tries again). A lost connection
 * is opened again, after longer and longer waits, but not after a refusal. A tab that is hidden for a minute closes
 * it, and opens it when it is seen again.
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

    const show = (status, error = null) => {
      over = status === "ended" || status === "failed";
      setState({ url, lines: log.shown.slice(), first: log.first, status, error, asOf: log.asOf });
    };
    const add = (items) => {
      for (const item of items) {
        log.raw.push(item);
        log.shown.push(typeof item === "string" ? splitStamp(item).text : item);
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

    async function connect() {
      clearTimeout(timer);
      const mine = (abort = new AbortController());
      const before = log.raw.filter((item) => typeof item === "string");
      const resume = before.length ? createResume(before) : null;
      let quiet;
      const heard = () => {
        clearTimeout(quiet);
        quiet = setTimeout(() => mine.abort("quiet"), QUIET_MS);
      };
      const lost = () => mine.signal.aborted && mine.signal.reason !== "quiet";
      try {
        heard();
        const response = await apiClient.open(resume ? withTail(url, RESUME_TAIL) : url, { signal: mine.signal });
        show("live");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parse = createFrameParser();
        for (;;) {
          const { value, done } = await reader.read();
          if (done || lost()) break;
          heard();
          for (const frame of parse(decoder.decode(value, { stream: true }))) {
            attempts = 0;
            log.asOf = Date.now();
            if (frame.type === "lines") {
              const { lines, gap } = resume ? resume(frame.lines) : { lines: frame.lines, gap: false };
              if (gap) add([{ note: "Some lines may be missing here." }]);
              add(lines);
              show("live");
            } else if (frame.type === "skipped") {
              const count = frame.count.toLocaleString("en-US");
              add([{ note: `${count} ${frame.count === 1 ? "line was" : "lines were"} skipped here.` }]);
              show("live");
            } else if (frame.type === "ended") {
              clearTimeout(quiet);
              mine.abort();
              if (frame.reason === "time_limit") connect();
              else show("ended");
              return;
            }
          }
        }
        if (!lost()) later(null);
      } catch (error) {
        if (lost() || stopped) return;
        // A refusal stays a refusal (E4). Anything else may pass.
        if (error.status >= 400 && error.status < 500) show("failed", error);
        else later(error.status ? error : null);
      } finally {
        clearTimeout(quiet);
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
    connect();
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
