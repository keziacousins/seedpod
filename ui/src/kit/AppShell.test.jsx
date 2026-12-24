import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./AppShell.jsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const groups = [[{ id: "fleet", label: "Fleet", href: "/fleet" }], [{ id: "secrets", label: "Secrets", href: "/secrets" }]];
const shell = (props) => (
  <AppShell
    groups={groups}
    current="fleet"
    crumbs={[{ label: "Fleet", href: "/fleet" }, { label: "dev-stack" }]}
    theme="dark"
    {...props}
  >
    content
  </AppShell>
);

describe("AppShell", () => {
  it("L7: theme, log out and collapse are in the nav, the top bar holds the breadcrumb", () => {
    const onTheme = vi.fn();
    const onLogout = vi.fn();
    render(shell({ onTheme, onLogout }));
    const nav = screen.getByRole("navigation", { name: "Main" });
    fireEvent.click(screen.getByRole("button", { name: "Light theme" }));
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onTheme).toHaveBeenCalled();
    expect(onLogout).toHaveBeenCalled();
    expect(nav.contains(screen.getByRole("button", { name: "Collapse navigation" }))).toBe(true);
    expect(screen.getByRole("banner").textContent).toBe("Fleet/dev-stack");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("dev-stack");
  });

  it("E7: offers a new version only when there is one", () => {
    const onUpdate = vi.fn();
    const { rerender } = render(shell());
    expect(screen.queryByText("Load new version")).toBeNull();
    rerender(shell({ onUpdate }));
    fireEvent.click(screen.getByText("Load new version"));
    expect(onUpdate).toHaveBeenCalled();
  });

  it("marks the current section, and keeps names and tooltips when collapsed", () => {
    render(shell());
    const fleet = () => screen.getByTitle("Fleet");
    expect(fleet().getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBeTruthy();
    expect(fleet().textContent).toBe("Fleet");
  });

  it("F1: forms and dialogs are mounted in the stage, beside its content", () => {
    render(shell({ overlay: <div data-testid="over" /> }));
    expect(screen.getByTestId("over").parentElement).toBe(screen.getByRole("main"));
  });

  it("E5: says Reconnecting, politely, with the attention mark", () => {
    const view = render(shell({ live: "on" }));
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Live");
    view.rerender(shell({ live: "reconnecting" }));
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("Reconnecting");
    expect(status.querySelector(".sp-t-warn")).toBeTruthy();
  });

  it("E5: says when the key may not have live updates, with a neutral mark and the reason", () => {
    render(shell({ live: "denied" }));
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("No live updates");
    expect(status.title).toContain("events:stream");
    expect(status.querySelector(".sp-t-idle")).toBeTruthy();
  });

  it("K1: a plain click on a link calls back, a modified one is left to the browser", () => {
    const onClick = vi.fn();
    render(shell({ groups: [[{ id: "fleet", label: "Fleet", href: "/fleet", onClick }]] }));
    const link = screen.getByTitle("Fleet");
    expect(fireEvent.click(link)).toBe(false);
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("remembers that the nav is collapsed", () => {
    render(shell());
    fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));
    cleanup();
    render(shell());
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBeTruthy();
  });
});
