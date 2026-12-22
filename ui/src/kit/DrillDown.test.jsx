import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DrillDown } from "./DrillDown.jsx";
import { Panel } from "./Panel.jsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function List({ cover }) {
  const [text, setText] = useState("");
  return (
    <div>
      <span>cover {cover}</span>
      <input aria-label="Filter" value={text} onInput={(event) => setText(event.currentTarget.value)} />
    </div>
  );
}

function Demo() {
  const [open, setOpen] = useState(0);
  return (
    <>
      <button onClick={() => setOpen(1)}>one</button>
      <button onClick={() => setOpen(2)}>two</button>
      <DrillDown
        list={(cover) => <List cover={cover} />}
        panels={[
          open > 0 && ((covered) => <Panel key="a" title="first" covered={covered} onClose={() => setOpen(0)} />),
          open > 1 && <Panel key="b" title="second" onClose={() => setOpen(1)} />,
        ]}
      />
    </>
  );
}

const click = (name) => act(() => fireEvent.click(screen.getByText(name)));
const covered = (name) => screen.getByRole("region", { name }).classList.contains("sp-panel-covered");

describe("DrillDown", () => {
  it("L2, L3: tells the list and the panels how much shows, and keeps the list mounted", async () => {
    render(<Demo />);
    fireEvent.input(screen.getByLabelText("Filter"), { target: { value: "dev" } });
    screen.getByText("cover none");
    await click("one");
    screen.getByText("cover names");
    expect(covered("first")).toBe(false);
    await click("two");
    screen.getByText("cover marks");
    expect(covered("first")).toBe(true);
    expect(covered("second")).toBe(false);
    expect(screen.getByLabelText("Filter").value).toBe("dev");
  });

  it("K2: Escape closes the rightmost panel first", async () => {
    render(<Demo />);
    await click("one");
    await click("two");
    await act(() => fireEvent.keyDown(document.activeElement, { key: "Escape" }));
    expect(screen.queryByRole("region", { name: "second" })).toBeNull();
    screen.getByRole("region", { name: "first" });
    await act(() => fireEvent.keyDown(document.activeElement, { key: "Escape" }));
    expect(screen.queryByRole("region", { name: "first" })).toBeNull();
  });

  it("L9: on a narrow screen what is covered is inert", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    render(<Demo />);
    const inert = (name) => Boolean(screen.getByRole("region", { name }).parentElement.inert);
    const listInert = () => Boolean(screen.getByLabelText("Filter").closest(".sp-level").inert);
    expect(listInert()).toBe(false);
    await click("one");
    expect(listInert()).toBe(true);
    await click("two");
    expect(inert("first")).toBe(true);
    expect(inert("second")).toBe(false);
  });
});
