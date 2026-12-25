import { render, screen } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import { PRESSURE_LIMITS } from "../lib/metrics.js";
import { UsageLine, usageTone } from "./UsageLine.jsx";

const NOW = 1_800_000_000;
const response = { now: new Date(NOW * 1000).toISOString(), window_seconds: 60, interval_seconds: 15 };
const series = (values) => ({ t: values.map((_, i) => NOW - 60 + i * 15), cpu_percent: values });
const draw = (values, props) =>
  render(<UsageLine series={series(values)} field="cpu_percent" response={response} label="CPU" {...props} />).container;
const toneOf = (container) => container.querySelector("svg").getAttribute("class").match(/sp-t-(\w+)/)[1];

describe("UsageLine", () => {
  it.each([
    [74.9, undefined, "none"],
    [75, undefined, "warn"],
    [90, undefined, "fail"],
    [9, PRESSURE_LIMITS, "none"],
    [10, PRESSURE_LIMITS, "warn"],
    [25, PRESSURE_LIMITS, "fail"],
    [99, null, "none"],
    [null, undefined, "none"],
  ])("S4: %s with limits %o is %s", (value, limits, tone) => {
    expect(usageTone(value, limits)).toBe(tone);
    expect(toneOf(draw([5, 5, 5, 5, 5], { value, limits }))).toBe(tone);
  });

  it("S4: without a value it takes the newest reading, not an old peak", () => {
    expect(toneOf(draw([95, 95, 95, 95, 20]))).toBe("none");
    expect(toneOf(draw([20, 20, 20, 20, 95]))).toBe("fail");
    expect(toneOf(draw([95, 95, 95, 95, null]))).toBe("none");
  });

  it("a figure with no natural top has no limit", () => {
    expect(toneOf(draw([500, 500, 500], { max: "auto", value: 500 }))).toBe("none");
  });

  it("leaves room above the largest reading when there is no natural top", () => {
    const [, line] = draw([500, 500], { max: "auto" }).querySelectorAll("path");
    expect(line.getAttribute("d")).toBe("M0 4L18 4"); // four fifths of the 20 high
  });

  it("draws a request and a limit across the line, with room above the highest", () => {
    const marks = [
      { kind: "request", value: 250 },
      { kind: "limit", value: 1000 },
    ];
    const container = draw([500, 500], { max: "auto", marks });
    const lines = [...container.querySelectorAll("line")];
    expect(lines.map((line) => line.getAttribute("class"))).toEqual(["sp-line-mark sp-line-request", "sp-line-mark sp-line-limit"]);
    const [request, limit] = lines.map((line) => Number(line.getAttribute("y1")));
    expect(limit).toBeGreaterThan(0);
    expect(request).toBeGreaterThan(limit);
    expect(draw([500, 500], { max: "auto" }).querySelectorAll("line")).toHaveLength(0);
  });

  it("S5: draws nothing without a reading, so that the figure can say no data", () => {
    expect(draw([null, null, null]).innerHTML).toBe("");
    expect(render(<UsageLine field="cpu_percent" response={null} />).container.innerHTML).toBe("");
  });

  it("S5: a gap stays a gap in the line and in the area under it", () => {
    const [area, line] = draw([10, 20, null, 30, 40]).querySelectorAll("path");
    expect(line.getAttribute("d").match(/M/g)).toHaveLength(2);
    expect(area.getAttribute("d")).toBe("M0 18L18 16L18 21L0 21ZM54 14L72 12L72 21L54 21Z");
  });

  it("has a name, and the size it is asked for", () => {
    const container = draw([1, 2, 3], { size: "gauge" });
    expect(screen.getByRole("img", { name: "CPU, last hour" })).toBeTruthy();
    expect(container.querySelector("svg").getAttribute("viewBox")).toBe("0 -1 240 48");
  });
});
