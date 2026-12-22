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

const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d) /;

/** The text of a line as the server sends it, without the time that the node gave it. */
export const withoutStamp = (line) => line.replace(STAMP, "");

/**
 * For a connection that follows a lost one. It starts with a tail of the log, which may have lines that are shown
 * already. They are found by the lines themselves, time and text, and not by comparing times: a node's clock can go
 * back. `shown` is what is shown, oldest first: raw lines, and a `{note}` where lines are missing. `limit` is the
 * length of the tail that was asked for.
 *
 * `push(lines)` takes each batch. It returns null while it cannot tell yet, and then `{lines, gap}` with the lines to
 * add; after that it returns every batch as it is. `flush()` decides with what has come: call it when the tail is
 * over. If the lines shown are not in the tail, all of it is new, and `gap` says that lines may be missing before it.
 */
export function createResume(shown, limit) {
  let end = shown.length;
  while (end > 0 && typeof shown[end - 1] !== "string") end -= 1;
  let start = end;
  while (start > 0 && typeof shown[start - 1] === "string") start -= 1;
  const run = shown.slice(start, end); // the newest lines with no hole in them
  let held = [];
  let done = run.length === 0;

  // The place in the tail of the last line shown: where the most lines before it agree too. Among equals the first,
  // which shows a line twice rather than not at all.
  const find = () => {
    let at = -1;
    let most = -1;
    const last = run.length - 1;
    for (let p = 0; p < held.length; p++) {
      if (held[p] !== run[last]) continue;
      let same = 0;
      while (same < p && same < last && held[p - same - 1] === run[last - same - 1]) same += 1;
      // It must agree to the start of the tail or to the start of what is shown.
      if ((same === p || same === last) && same > most) [at, most] = [p, same];
    }
    return at;
  };
  const decide = (lines, gap) => {
    done = true;
    held = [];
    return { lines, gap };
  };
  const flush = () => (done || !held.length ? null : decide(held, true));

  return {
    push(lines) {
      if (done) return { lines, gap: false };
      held = held.concat(lines);
      const at = find();
      if (at >= 0) return decide(held.slice(at + 1), false);
      return held.length >= limit ? flush() : null;
    },
    flush,
  };
}
