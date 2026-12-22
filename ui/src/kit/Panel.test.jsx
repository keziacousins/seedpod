import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Panel } from "./Panel.jsx";

afterEach(cleanup);

const tabs = [
  { id: "overview", label: "Overview", href: "/a" },
  { id: "pods", label: "Pods", count: 11, href: "/a/pods" },
];

describe("Panel", () => {
  it("L8: tabs are links with aria-current, and a plain click calls back with the id", () => {
    const onTab = vi.fn();
    render(<Panel title="dev-stack" tabs={tabs} tab="pods" onTab={onTab} />);
    screen.getByRole("navigation", { name: "dev-stack sections" });
    const pods = screen.getByRole("link", { name: "Pods 11" });
    expect(pods.getAttribute("aria-current")).toBe("page");
    expect(pods.getAttribute("href")).toBe("/a/pods");
    fireEvent.click(screen.getByRole("link", { name: "Overview" }));
    expect(onTab).toHaveBeenCalledWith("overview");
    expect(fireEvent.click(pods, { ctrlKey: true })).toBe(true);
    expect(onTab).toHaveBeenCalledTimes(1);
  });

  it("K1: a tab without an href is a button", () => {
    render(<Panel title="x" tabs={[{ id: "a", label: "Steps" }]} tab="a" />);
    screen.getByRole("button", { name: "Steps" });
  });

  it("L1: the body is one scroll area, and a flush body adds none", () => {
    const view = render(<Panel title="x">text</Panel>);
    expect(view.container.querySelectorAll(".sp-scroll")).toHaveLength(1);
    view.rerender(
      <Panel title="x" flush>
        text
      </Panel>,
    );
    expect(view.container.querySelectorAll(".sp-scroll")).toHaveLength(0);
  });

  it("shows the title, the state in words and a close button", () => {
    const onClose = vi.fn();
    render(<Panel title="dev-stack" tone="ok" state="Active" onClose={onClose} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("dev-stack");
    expect(screen.getByText("Active").className).toContain("sp-t-ok");
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(onClose).toHaveBeenCalled();
  });
});
