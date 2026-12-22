import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "./Button.jsx";
import { Segments } from "./Segments.jsx";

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

/** True once `on` has lasted 300 ms (E1). */
function useDelayed(on) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) return setLate(false);
    const timer = setTimeout(() => setLate(true), 300);
    return () => clearTimeout(timer);
  }, [on]);
  return on && late;
}

/**
 * A log in the body of a `flush` panel. `lines` is the text the API sends, or a list of lines. The view follows the
 * newest line until the person scrolls up, and then offers "Jump to newest".
 *
 * `containers` is a list of `{id, label}`. The lines to load, "Previous run" and "Refresh" show when their callbacks
 * are given. The filter and the wrap switch are the view's own. `error` is `{message, onRetry, asOf}` (E4).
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
  onRefresh,
  loading = false,
  error,
}) {
  const [filter, setFilter] = useState("");
  const [wrap, setWrap] = useState(true);
  const [follow, setFollow] = useState(true);
  const scroller = useRef(null);
  const lastTop = useRef(0);
  const waiting = useDelayed(loading && !lines.length);

  const all = useMemo(() => {
    if (typeof lines !== "string") return lines;
    return lines ? lines.replace(/\n$/, "").split("\n") : [];
  }, [lines]);
  const needle = filter.toLowerCase();
  const found = [];
  all.forEach((line, i) => {
    if (!needle || line.toLowerCase().includes(needle)) found.push(i);
  });
  const shown = found.slice(-LINE_CAP);

  const toNewest = () => {
    const el = scroller.current;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  };
  useLayoutEffect(() => {
    if (follow) toNewest();
  });

  const onScroll = () => {
    const el = scroller.current;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    if (atEnd) setFollow(true);
    else if (el.scrollTop < lastTop.current) setFollow(false);
    lastTop.current = el.scrollTop;
  };

  // Escape empties the filter first. The panel closes on the next one.
  const onFilterKey = (event) => {
    if (event.key !== "Escape" || !filter) return;
    event.preventDefault();
    setFilter("");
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
        <input
          class="sp-field sp-logs-filter"
          type="search"
          aria-label="Filter lines"
          placeholder="Filter lines"
          value={filter}
          onInput={(event) => setFilter(event.currentTarget.value)}
          onKeyDown={onFilterKey}
        />
        {onTail && (
          <select
            class="sp-field"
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
            {error.asOf && ` These lines are from ${error.asOf}.`}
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
            const { time, level, text } = parseLine(all[i]);
            return (
              <div key={i} class={time ? "sp-log-line" : "sp-log-line sp-log-bare"}>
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
