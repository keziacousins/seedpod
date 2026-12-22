import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { Button, Icon, Segments, StateMark, Tag, iconNames } from "./index.js";

describe("StateMark", () => {
  it("S2: every tone has its own shape", () => {
    const shapes = ["ok", "busy", "warn", "fail", "idle"].map((tone) => {
      const { container } = render(<StateMark tone={tone} />);
      expect(container.querySelector("svg").getAttribute("class")).toBe(`sp-mark sp-t-${tone}`);
      return container.querySelector("svg").innerHTML;
    });
    expect(new Set(shapes).size).toBe(5);
  });

  it.each(["none", undefined, "purple"])("S3: tone %s draws nothing", (tone) => {
    expect(render(<StateMark tone={tone} />).container.innerHTML).toBe("");
  });

  it("is named only when it has a label", () => {
    const { container, rerender } = render(<StateMark tone="ok" />);
    expect(container.querySelector("svg").getAttribute("aria-hidden")).toBe("true");
    rerender(<StateMark tone="ok" label="Active" />);
    expect(screen.getByRole("img", { name: "Active" })).toBeTruthy();
  });
});

describe("Button (K1)", () => {
  it("is a real button that does not submit a form", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Extend time</Button>);
    const button = screen.getByRole("button", { name: "Extend time" });
    expect(button.type).toBe("button");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("takes its kind and the rest of its attributes", () => {
    render(
      <Button kind="primary" type="submit" disabled class="extra">
        Create instance
      </Button>,
    );
    const button = screen.getByRole("button");
    expect(button.className).toBe("sp-btn sp-btn-primary extra");
    expect([button.type, button.disabled]).toEqual(["submit", true]);
  });

  it("with only an icon is named by its label", () => {
    render(<Button kind="quiet" icon="close" label="Close panel" />);
    const button = screen.getByRole("button", { name: "Close panel" });
    expect(button.textContent).toBe("");
    expect(button.className).toContain("sp-btn-icon");
  });

  it("with an href is a link: a plain click calls back, a click with a modifier does not", () => {
    const onClick = vi.fn();
    const onWindow = vi.fn((event) => event.preventDefault());
    window.addEventListener("click", onWindow);
    render(
      <Button href="/clusters/1" onClick={onClick}>
        Open
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Open" });
    expect(fireEvent.click(link)).toBe(false);
    expect(onClick).toHaveBeenCalledOnce();
    expect(onWindow).not.toHaveBeenCalled(); // where preact-router listens
    fireEvent.click(link, { metaKey: true });
    expect(onClick).toHaveBeenCalledOnce();
    expect(onWindow).toHaveBeenCalledOnce();
    window.removeEventListener("click", onWindow);
  });
});

describe("Segments", () => {
  it("K1: is a named group of buttons that says which is chosen", () => {
    const onChange = vi.fn();
    const options = [
      { id: "all", label: "All", count: 8 },
      { id: "none", label: "Failed", count: 0 },
      { id: "plain", label: "Plain" },
    ];
    render(<Segments label="Show" options={options} value="all" onChange={onChange} />);
    expect(screen.getByRole("group", { name: "Show" })).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["All 8", "true"],
      ["Failed 0", "false"],
      ["Plain", "false"],
    ]);
    fireEvent.click(screen.getByText("Plain"));
    expect(onChange).toHaveBeenCalledWith("plain");
  });
});

describe("Icon and Tag", () => {
  it("every icon draws, and is hidden from screen readers", () => {
    for (const name of iconNames) {
      const svg = render(<Icon name={name} />).container.querySelector("svg");
      expect(svg.getAttribute("aria-hidden")).toBe("true");
    }
  });
  it("an unknown icon draws nothing", () => {
    expect(render(<Icon name="constructors" />).container.innerHTML).toBe("");
  });
  it("a tag can be mono", () => {
    render(<Tag mono>app=api</Tag>);
    expect(screen.getByText("app=api").className).toBe("sp-tag sp-mono");
  });
});
