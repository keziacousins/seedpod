import { describe, expect, it } from "vitest";
import { createFrameParser, createResume, withoutStamp } from "./log-follow.js";

const at = (seconds, text) => `2026-12-22T09:00:${seconds}Z ${text}`;

describe("createFrameParser", () => {
  it("gives each frame once, however the text is cut", () => {
    const parse = createFrameParser();
    expect(parse('data: {"type":"keep')).toEqual([]);
    expect(parse('alive"}\n\ndata: {"type":"ended","reason":"log_ended"}\n')).toEqual([{ type: "keepalive" }]);
    expect(parse("\n")).toEqual([{ type: "ended", reason: "log_ended" }]);
  });

  it("leaves out comments", () => {
    expect(createFrameParser()(": hello\n\n")).toEqual([]);
  });
});

describe("withoutStamp", () => {
  it("takes the node's time off the text, and keeps the app's own", () => {
    expect(withoutStamp(at("01.5", "2026-12-22T09:00:00.000Z INFO x"))).toBe("2026-12-22T09:00:00.000Z INFO x");
    expect(withoutStamp("2026-12-22T10:00:01.000000001+01:00 a")).toBe("a");
    expect(withoutStamp("no time")).toBe("no time");
  });
});

describe("createResume", () => {
  const shown = [at("01", "a"), at("02.5", "tick"), at("02.5", "tick")];
  const resume = (lines = shown, limit = 1000) => createResume(lines, limit);

  it("leaves out what is shown, and keeps equal lines that are not", () => {
    const next = resume();
    const tick = at("02.5", "tick");
    expect(next.push([at("00", "older"), at("01", "a"), tick, tick, tick])).toEqual({ lines: [tick], gap: false });
    // Once the lines shown have passed, nothing is left out.
    expect(next.push([tick, at("01", "a")])).toEqual({ lines: [tick, at("01", "a")], gap: false });
  });

  it("drops nothing after a clock that went back", () => {
    const next = resume([at("50", "a"), at("20", "b")]);
    const after = [at("21", "NEW 1"), at("30", "x"), at("40", "y")];
    expect(next.push([at("50", "a"), at("20", "b"), ...after])).toEqual({ lines: after, gap: false });
  });

  it("finds them in a tail that starts later than what is shown, and over several batches", () => {
    const next = resume();
    expect(next.push([at("02.5", "tick")])).toEqual({ lines: [], gap: false });
    const later = resume();
    expect(later.push([at("00", "older"), at("01", "a")])).toBeNull();
    expect(later.push([at("02.5", "tick"), at("02.5", "tick"), at("03", "new")])).toEqual({ lines: [at("03", "new")], gap: false });
  });

  it("shows the whole tail, and says that lines may be missing, when the lines shown are not in it", () => {
    const tail = [at("00", "older by the clock"), at("09", "late")];
    const next = resume();
    expect(next.push(tail)).toBeNull();
    expect(next.flush()).toEqual({ lines: tail, gap: true });
    expect(next.flush()).toBeNull();
    expect(resume(shown, 2).push(tail)).toEqual({ lines: tail, gap: true }); // all that was asked for has come
    expect(resume().flush()).toBeNull();
  });

  it("does not take one equal line for the lines shown if those before it differ", () => {
    const next = resume([at("01", "a"), at("02", "b")]);
    expect(next.push([at("01", "other"), at("02", "b")])).toBeNull();
  });

  it("compares with the newest lines after a hole", () => {
    const next = resume([at("01", "a"), { note: "skipped" }, at("05", "e"), at("06", "f")]);
    expect(next.push([at("04", "d"), at("05", "e"), at("06", "f"), at("07", "g")])).toEqual({ lines: [at("07", "g")], gap: false });
  });
});
