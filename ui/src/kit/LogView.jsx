import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "./Button.jsx";
import { FilterInput } from "./FilterInput.jsx";
import { Segments } from "./Segments.jsx";
import { age } from "./table-data.js";
import { useSlow } from "./useSlow.js";

/** Only this many of the newest lines are drawn, so that a long log stays fast. The filter looks at all of them. */
export const LINE_CAP = 2000;

// "2026-12-22T09:10:00.000Z INFO text": the time and the level are optional.
const LINE = /^(?:\d{4}-\d\d-\d\d[T ](\d\d:\d\d:\d\d(?:\.\d{1,3})?)\S*\s)?(?:(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\b:?\s*)?([\s\S]*)$/;
const LEVEL_TONE = { WARN: "sp-t-warn", WARNING: "sp-t-warn", ERROR: "sp-t-fail", FATAL: "sp-t-fail" };

export function parseLine(line) {
  const [, time = "", level = "", text] = LINE.exec(line);
  return { time, level, text };
}

const count = (n) => n.toLocaleString("en-US");

/** True if `list` from `start` begins as `head` does. A few lines are enough: they carry their times. */
const startsAt = (list, start, head) => {
  const length = Math.min(3, head.length, list.length - start);
  for (let i = 0; i < length; i++) if (list[start + i] !== head[i]) return false;
  return length > 0;
};

/**
 * How many lines went from the top between two versions of a log (negative: how many came in above). Null when the
 * two do not overlap.
 */
function dropped(before, after) {
  for (let i = 0; i < before.length; i++) if (startsAt(before, i, after)) return i;
  for (let i = 1; i < after.length; i++) if (startsAt(after, i, before)) return -i;
  return null;
}

/**
 * A key for the first line, so that each line keeps its key while the log moves under it. `given` is that key, for a
 * caller that knows how many lines went from the top.
 */
function useFirstKey(lines, given) {
  const seen = useRef({ lines, first: 0 });
  if (given != null) seen.current = { lines, first: given };
  else if (seen.current.lines !== lines) {
    const gone = dropped(seen.current.lines, lines);
    seen.current = { lines, first: seen.current.first + (gone ?? seen.current.lines.length) };
  }
  return seen.current.first;
}

/** Makes the view draw again, so that the age of old lines stays true. */
function useTick(on) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(timer);
  }, [on]);
}

/**
 * A log in the body of a `flush` panel. `lines` is the text the API sends, or a list of lines. The view follows the
 * newest line until the person scrolls up, and then offers "Jump to newest". While it is paused, the line at the top
 * stays where it is. Another container or run starts at the newest line again.
 *
 * `containers` is a list of `{id, label}`. The lines to load, "Follow", "Previous run" and "Refresh" show when their
 * callbacks are given. A previous run cannot be followed. `status` says what a followed log is doing, such as
 * "Reconnecting"; `onFollowAgain` adds a button to it.
 * An item of `lines` may be `{note}`, which says that lines are missing there; `first` is how many lines went from the
 * top of a list that grows. The filter and the wrap switch are the view's own. `error` is `{message, onRetry, asOf}` (E4); `asOf`
 * is an ISO string, ms or a Date.
 */
export function LogView({
  lines = [],
  containers = [],
  container,
  onContainer,
  tail,
  tailOptions = [50, 100, 500],
  onTail,
  previous = false,
  onPrevious,
  followed = false,
  onFollow,
  status,
  onFollowAgain,
  first,
  onRefresh,
  loading = false,
  error,
}) {
  const [filter, setFilter] = useState("");
  const [wrap, setWrap] = useState(true);
  const [follow, setFollow] = useState(true);
  const scroller = useRef(null);
  const lastTop = useRef(0);
  const anchor = useRef(null);
  const waiting = useSlow(loading && !lines.length);

  const all = useMemo(() => {
    if (typeof lines !== "string") return lines;
    return lines ? lines.replace(/\n$/, "").split("\n") : [];
  }, [lines]);
  const needle = filter.toLowerCase();
  const found = [];
  all.forEach((line, i) => {
    if (!needle || (typeof line === "string" && line.toLowerCase().includes(needle))) found.push(i);
  });
  const shown = found.slice(-LINE_CAP);
  const firstKey = useFirstKey(all, first);
  useTick(error?.asOf != null);

  const toNewest = () => {
    const el = scroller.current;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  };
  // The line at the top of the view, and how far down it is.
  const remember = () => {
    const el = scroller.current;
    const rows = el.querySelectorAll(".sp-log-line");
    const row = [...rows].find((line) => line.offsetTop + line.offsetHeight > el.scrollTop);
    anchor.current = row ? { key: row.dataset.line, top: row.offsetTop - el.scrollTop } : null;
  };

  useLayoutEffect(() => setFollow(true), [container, previous]);
  // New lines, a filter or wrapping may move what is being read: put it back.
  useLayoutEffect(() => {
    if (follow || !anchor.current) return;
    const el = scroller.current;
    const row = el.querySelector(`[data-line="${anchor.current.key}"]`);
    if (row) el.scrollTop = row.offsetTop - anchor.current.top;
    lastTop.current = el.scrollTop;
    remember();
  }, [all, needle, wrap]);
  useLayoutEffect(() => {
    if (follow) toNewest();
  });

  const onScroll = () => {
    const el = scroller.current;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    // Only the person going down resumes. A log that got shorter also ends up at its end.
    const resumed = atEnd && el.scrollTop > lastTop.current;
    if (resumed) setFollow(true);
    else if (!atEnd && el.scrollTop < lastTop.current) setFollow(false);
    lastTop.current = el.scrollTop;
    if (!resumed) remember();
  };

  let empty = "";
  if (waiting) empty = "Loading";
  else if (!loading && !error && !all.length) empty = "No log lines.";
  else if (all.length && !found.length) empty = `Nothing matches "${filter}".`;

  return (
    <div class="sp-logs">
      <div class="sp-viewbar">
        {containers.length > 0 && (
          <Segments label="Container" options={containers} value={container} onChange={onContainer} />
        )}
        <FilterInput class="sp-logs-filter" label="Filter lines" value={filter} onChange={setFilter} />
        {onTail && (
          <select
            class="sp-field sp-logs-tail"
            aria-label="Lines to load"
            value={String(tail)}
            onChange={(event) => onTail(Number(event.currentTarget.value))}
          >
            {tailOptions.map((n) => (
              <option key={n} value={String(n)}>
                {count(n)} lines
              </option>
            ))}
          </select>
        )}
        {onFollow && (
          <label class="sp-logs-check" title={previous ? "A previous run cannot be followed." : undefined}>
            <input
              type="checkbox"
              checked={followed && !previous}
              disabled={previous}
              onChange={(event) => onFollow(event.currentTarget.checked)}
            />
            Follow
          </label>
        )}
        {onPrevious && (
          <label class="sp-logs-check">
            <input type="checkbox" checked={previous} onChange={(event) => onPrevious(event.currentTarget.checked)} />
            Previous run
          </label>
        )}
        <label class="sp-logs-check">
          <input type="checkbox" checked={wrap} onChange={(event) => setWrap(event.currentTarget.checked)} />
          Wrap
        </label>
        <span class="sp-logs-status" role="status">
          {status}
        </span>
        {onFollowAgain && <Button onClick={onFollowAgain}>Follow again</Button>}
        {onRefresh && (
          <Button class="sp-logs-refresh" onClick={onRefresh}>
            Refresh
          </Button>
        )}
      </div>
      {error && (
        <div class="sp-logs-error" role="alert">
          <span>
            {error.message}
            {error.asOf != null && ` These lines are ${age(error.asOf)} old.`}
          </span>
          {error.onRetry && <Button onClick={error.onRetry}>Try again</Button>}
        </div>
      )}
      <div class="sp-logs-body">
        <div
          ref={scroller}
          class={wrap ? "sp-log sp-mono" : "sp-log sp-log-nowrap sp-mono"}
          tabIndex={0}
          role="group"
          aria-label="Log lines"
          onScroll={onScroll}
        >
          {empty && <p class="sp-log-empty">{empty}</p>}
          {found.length > shown.length && (
            <p class="sp-log-cap">
              Showing the newest {count(shown.length)} of {count(found.length)} lines. Filter to find older ones.
            </p>
          )}
          {shown.map((i) => {
            if (typeof all[i] !== "string") {
              return (
                <div key={firstKey + i} data-line={firstKey + i} class="sp-log-line sp-log-bare sp-log-note">
                  {all[i].note}
                </div>
              );
            }
            const { time, level, text } = parseLine(all[i]);
            return (
              <div key={firstKey + i} data-line={firstKey + i} class={time ? "sp-log-line" : "sp-log-line sp-log-bare"}>
                {time && <span class="sp-log-time">{time}</span>}
                {time && <span class={LEVEL_TONE[level] || "sp-t-none"}>{level}</span>}
                <span class="sp-log-text">{time || !level ? text : all[i]}</span>
              </div>
            );
          })}
        </div>
        {!follow && (
          <Button
            class="sp-log-jump"
            onClick={() => {
              setFollow(true);
              toNewest();
              scroller.current.focus({ preventScroll: true });
            }}
          >
            Jump to newest
          </Button>
        )}
      </div>
    </div>
  );
}
