/** What following a log needs that has no state of Preact and no request in it (DR-0074). */

/** Takes the text of an event stream as it comes, and returns the frames that are complete. */
export function createFrameParser() {
  let rest = "";
  return (chunk) => {
    const parts = (rest + chunk).split("\n\n");
    rest = parts.pop();
    return parts
      .map((part) =>
        part
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n"),
      )
      .filter(Boolean)
      .map((data) => JSON.parse(data));
  };
}

const STAMP = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d) /;

/**
 * A line as the server sends it: the time the node gave it, and the text. `key` sorts as the times do, to the
 * nanosecond, and is null for a line without a time.
 */
export function splitStamp(line) {
  const found = STAMP.exec(line);
  if (!found) return { key: null, text: line };
  const [all, seconds, fraction = "", zone] = found;
  const key = `${String(Date.parse(seconds + zone)).padStart(15, "0")}.${fraction.padEnd(9, "0")}`;
  return { key, text: line.slice(all.length) };
}

/**
 * For a connection that follows a lost one. It starts with a tail of the log, which has lines that are shown already.
 * A line older than the newest one shown is one of them. At that very time, it is one as often as it is shown: two equal
 * lines stay two. `shown` is the raw lines, oldest first.
 *
 * `take(lines)` returns the new ones. `gap` is true if the tail begins after the last line shown, so that lines may be
 * missing between.
 */
export function createResume(shown) {
  let newest = null;
  for (const line of shown) {
    const { key } = splitStamp(line);
    if (key !== null && (newest === null || key > newest)) newest = key;
  }
  const atNewest = new Map();
  for (const line of shown) {
    if (splitStamp(line).key === newest) atNewest.set(line, (atNewest.get(line) || 0) + 1);
  }
  let first = true;
  return (lines) => {
    let gap = false;
    const kept = lines.filter((line) => {
      const { key } = splitStamp(line);
      if (first) gap = newest !== null && key !== null && key > newest;
      first = false;
      if (newest === null || key === null || key > newest) return true;
      if (key < newest) return false;
      const left = atNewest.get(line) || 0;
      if (left) atNewest.set(line, left - 1);
      return !left;
    });
    return { lines: kept, gap };
  };
}
