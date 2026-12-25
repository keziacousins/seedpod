import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Banner } from "./Banner.jsx";
import { Facts } from "./Facts.jsx";
import { Gauges } from "./Gauges.jsx";
import { Notice } from "./Notice.jsx";
import { Section } from "./Section.jsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Facts", () => {
  it("shows links, mono, tone, an action and a dash for nothing", () => {
    const onClick = vi.fn();
    render(
      <Facts
        items={[
          { label: "Address", value: "dev.test", href: "https://dev.test" },
          { label: "Cluster", value: "web", href: "/fleet/web" },
          { label: "ID", value: "c7e1", mono: true },
          { label: "Restarts", value: 14, tone: "warn" },
          { label: "Value", value: "••••", action: { label: "Show", icon: "show", onClick } },
          { label: "Finished", value: "" },
        ]}
      />,
    );
    expect(screen.getByRole("link", { name: "dev.test" }).target).toBe("_blank");
    expect(screen.getByRole("link", { name: "web" }).target).toBe("");
    expect(screen.getByText("c7e1").className).toBe("sp-mono");
    expect(screen.getByText("14").className).toBe("sp-t-warn");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(onClick).toHaveBeenCalled();
    screen.getByText("–");
  });

  it.each([
    ["Copied", () => Promise.resolve()],
    ["Could not copy", () => Promise.reject(new Error("no"))],
  ])("copy says %s", async (said, writeText) => {
    const write = vi.fn(writeText);
    vi.stubGlobal("navigator", { clipboard: { writeText: write } });
    render(<Facts items={[{ label: "ID", value: "c7e1", copy: true }]} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy" })));
    expect(write).toHaveBeenCalledWith("c7e1");
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toBe(said));
    expect(screen.getByRole("button", { name: said })).toBeTruthy();
  });
});

const series = { t: [1000, 1015], cpu: [80, 92] };
const response = { now: "1970-01-01T00:16:55+00:00", window_seconds: 3600, interval_seconds: 15 };

describe("Gauges", () => {
  it("S4: colours the figure and line past a limit only", () => {
    const view = render(
      <Gauges
        items={[
          { label: "CPU", value: 92, series, field: "cpu", response, detail: "4 vCPU" },
          { label: "Swap", value: 3 },
        ]}
      />,
    );
    expect(screen.getByText("92%").className).toContain("sp-t-fail");
    expect(screen.getByText("3.0%").className).not.toContain("sp-t-");
    expect(view.container.querySelectorAll("svg")).toHaveLength(1);
    screen.getByText("4 vCPU");
  });

  it("S5: a missing figure says no data, with no line and no detail", () => {
    const view = render(<Gauges items={[{ label: "CPU", value: null, detail: "4 vCPU", series, field: "cpu" }]} />);
    screen.getByText("no data");
    expect(screen.queryByText("4 vCPU")).toBeNull();
    expect(view.container.querySelector("svg")).toBeNull();
  });

  it("S9: a request and limit stay when there is no reading", () => {
    render(<Gauges items={[{ label: "CPU", value: null, detail: "No request, limit 100m", keepDetail: true }]} />);
    screen.getByText("no data");
    screen.getByText("No request, limit 100m");
  });
});

describe("Banner, Section and Notice", () => {
  it("S6: a banner says what failed, why, and has the button", () => {
    render(<Banner tone="fail" title="worker did not start" text="Wave 1" action={<button>Open logs</button>} />);
    screen.getByText("worker did not start");
    screen.getByText("Wave 1");
    screen.getByRole("button", { name: "Open logs" });
  });

  it("a section has a heading and its action", () => {
    render(
      <Section title="Nodes" action={<button>All</button>}>
        body
      </Section>,
    );
    screen.getByRole("heading", { level: 3, name: "Nodes" });
    screen.getByRole("button", { name: "All" });
  });

  it("the notice is a status region that is there before the message", () => {
    const onDismiss = vi.fn();
    const view = render(<Notice onDismiss={onDismiss} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    view.rerender(<Notice text="Destroying dev-stack." onDismiss={onDismiss} />);
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toContain("Destroying dev-stack.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalled();
  });
});
