import { describe, expect, it } from "vitest";
import { createFrameParser, createResume, splitStamp } from "./log-follow.js";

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

describe("splitStamp", () => {
  it("takes the node's time off the text, and keeps the app's own", () => {
    expect(splitStamp(at("01.5", "2026-12-22T09:00:00.000Z INFO x")).text).toBe("2026-12-22T09:00:00.000Z INFO x");
    expect(splitStamp("no time")).toEqual({ key: null, text: "no time" });
    expect(splitStamp(at("01", "")).text).toBe("");
  });

  it("sorts as the times do, with any number of decimals and with a zone", () => {
    const keys = [at("01", "a"), at("01.000000001", "a"), at("01.1", "a"), at("01.12", "a")].map((line) => splitStamp(line).key);
    expect([...keys].sort()).toEqual(keys);
    expect(splitStamp("2026-12-22T10:00:01+01:00 a").key).toBe(keys[0]);
  });
});

describe("createResume", () => {
  const shown = [at("01", "a"), at("02.5", "tick"), at("02.5", "tick")];

  it("leaves out what is shown, and keeps equal lines that are not", () => {
    const take = createResume(shown);
    expect(take([at("01", "a"), at("02.5", "tick"), at("02.5", "tick"), at("02.5", "tick")])).toEqual({
      lines: [at("02.5", "tick")],
      gap: false,
    });
    expect(take([at("03", "tick"), at("03", "tick")]).lines).toEqual([at("03", "tick"), at("03", "tick")]);
  });

  it("works over several batches, and keeps a new line at the newest time", () => {
    const take = createResume(shown);
    expect(take([at("00", "older than all that is shown"), at("02.5", "tick")]).lines).toEqual([]);
    expect(take([at("02.5", "tick"), at("02.5", "other")]).lines).toEqual([at("02.5", "other")]);
  });

  it("says that lines may be missing if the tail starts after the last one shown", () => {
    const take = createResume(shown);
    expect(take([at("09", "late")]).gap).toBe(true);
    expect(take([at("10", "later")]).gap).toBe(false);
  });
});
