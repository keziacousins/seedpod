import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeView } from "./CodeView.jsx";
import { LINE_CAP, LogView, parseLine } from "./LogView.jsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const lines = "2026-12-22T09:10:00.000Z INFO GET /healthz\n2026-12-22T09:10:07.137Z ERROR refused\nplain text\n";
const rows = (view) => [...view.container.querySelectorAll(".sp-log-line")].map((row) => row.textContent);
const type = (value) => fireEvent.input(screen.getByRole("searchbox", { name: "Filter lines" }), { target: { value } });

/** happy-dom has no layout: say how tall the log is. */
function sized(view, scrollHeight = 1000) {
  const log = view.container.querySelector(".sp-log");
  Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(log, "clientHeight", { configurable: true, get: () => 100 });
  return log;
}

describe("LogView", () => {
  it("splits time and level, and leaves other lines whole", () => {
    expect(parseLine("2026-12-22T09:10:00.000Z WARN: slow")).toEqual({ time: "09:10:00.000", level: "WARN", text: "slow" });
    const view = render(<LogView lines={lines} />);
    expect(rows(view)).toEqual(["09:10:00.000INFOGET /healthz", "09:10:07.137ERRORrefused", "plain text"]);
  });

  it("E3: filters, and repeats the filter when nothing matches", () => {
    const view = render(<LogView lines={lines} />);
    type("REFUSED");
    expect(rows(view)).toHaveLength(1);
    type("api");
    screen.getByText('Nothing matches "api".');
  });

  it("K2: Escape empties the filter before anything else gets it", () => {
    render(<LogView lines={lines} />);
    type("x");
    const box = screen.getByRole("searchbox");
    expect(fireEvent.keyDown(box, { key: "Escape" })).toBe(false);
    expect(box.value).toBe("");
    expect(fireEvent.keyDown(box, { key: "Escape" })).toBe(true);
  });

  it("E3, E1, E4: empty, loading after 300 ms, and a failure with the old lines", async () => {
    vi.useFakeTimers();
    const view = render(<LogView lines="" />);
    screen.getByText("No log lines.");
    await act(() => view.rerender(<LogView lines="" loading />));
    expect(screen.queryByText("Loading")).toBeNull();
    await act(() => vi.advanceTimersByTime(300));
    screen.getByText("Loading");
    const onRetry = vi.fn();
    view.rerender(<LogView lines={lines} error={{ message: "502 from the API", onRetry, asOf: Date.now() - 4 * 60000 }} />);
    expect(screen.getByRole("alert").textContent).toContain("502 from the API These lines are 4m old.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    expect(rows(view)).toHaveLength(3);
  });

  it("follows the newest line, stops when the person scrolls up, and jumps back", async () => {
    const view = render(<LogView lines={["a"]} />);
    const log = sized(view);
    await act(() => view.rerender(<LogView lines={["a", "b"]} />));
    expect(log.scrollTop).toBe(1000);
    log.scrollTop = 400;
    await act(() => fireEvent.scroll(log));
    await act(() => view.rerender(<LogView lines={["a", "b", "c"]} />));
    expect(log.scrollTop).toBe(400);
    await act(() => fireEvent.click(screen.getByRole("button", { name: "Jump to newest" })));
    expect(log.scrollTop).toBe(1000);
    expect(screen.queryByRole("button", { name: "Jump to newest" })).toBeNull();
  });

  it("goes back to following for another container or run, and a short filter result does not", async () => {
    const view = render(<LogView lines={["a"]} container="api" />);
    const log = sized(view);
    const jump = () => screen.queryByRole("button", { name: "Jump to newest" });
    const pause = async () => {
      log.scrollTop = 1000;
      await act(() => fireEvent.scroll(log));
      log.scrollTop = 400;
      await act(() => fireEvent.scroll(log));
    };
    await pause();
    // What a filter with few lines does: the log gets shorter and the browser moves to its top.
    sized(view, 100);
    log.scrollTop = 0;
    await act(() => fireEvent.scroll(log));
    expect(jump()).toBeTruthy();

    sized(view);
    await act(() => view.rerender(<LogView lines={["b"]} container="tailscale" />));
    expect(jump()).toBeNull();
    await pause();
    await act(() => view.rerender(<LogView lines={["c"]} container="tailscale" previous />));
    expect(jump()).toBeNull();
    expect(log.scrollTop).toBe(1000);
  });

  it("draws only the newest lines of a long log, and says so", () => {
    const view = render(<LogView lines={Array.from({ length: LINE_CAP + 500 }, (_, i) => `line ${i}`)} />);
    expect(rows(view)).toHaveLength(LINE_CAP);
    screen.getByText("Showing the newest 2,000 of 2,500 lines. Filter to find older ones.");
    type("line 7");
    expect(rows(view)[0]).toBe("line 7");
  });

  it("has a container picker, lines to load, previous run, wrap and refresh", () => {
    const calls = { container: vi.fn(), tail: vi.fn(), previous: vi.fn(), refresh: vi.fn() };
    const view = render(
      <LogView
        lines={lines}
        containers={[{ id: "api", label: "api" }, { id: "tailscale", label: "tailscale" }]}
        container="api"
        onContainer={calls.container}
        tail={100}
        onTail={calls.tail}
        onPrevious={calls.previous}
        onRefresh={calls.refresh}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "tailscale" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Lines to load" }), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Previous run" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(calls.container).toHaveBeenCalledWith("tailscale");
    expect(calls.tail).toHaveBeenCalledWith(500);
    expect(calls.previous).toHaveBeenCalledWith(true);
    expect(calls.refresh).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Wrap" }));
    expect(view.container.querySelector(".sp-log-nowrap")).toBeTruthy();
  });
});

describe("CodeView", () => {
  it("shows the text read only, with Copy", () => {
    const view = render(<CodeView text={"a: 1\nb: 2"} label="YAML" />);
    expect(screen.getByRole("group", { name: "YAML" }).textContent).toBe("a: 1\nb: 2");
    expect(view.container.querySelector("textarea, input")).toBeNull();
    screen.getByRole("button", { name: "Copy" });
  });
});
