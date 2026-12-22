import { act, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShownOnce } from "./ShownOnce.jsx";

const show = async (props) => {
  await act(() => {
    render(<ShownOnce title="Copy your new key" label="API key" value="seedpod_abc" onDone={() => {}} {...props} />);
  });
};
const click = (el) =>
  act(async () => {
    fireEvent.click(el);
    await new Promise((done) => setTimeout(done));
  });
const button = (name) => screen.getByRole("button", { name });
const clipboard = (writeText) => vi.stubGlobal("navigator", { clipboard: { writeText } });

describe("ShownOnce", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("F6: says it is shown once and holds the value in a labelled, read-only box", async () => {
    await show();
    expect(screen.getByText(/only time Seedpod shows it/)).toBeTruthy();
    const box = screen.getByRole("textbox", { name: "API key" });
    expect(box.value).toBe("seedpod_abc");
    expect(box.readOnly).toBe(true);
    expect(document.activeElement).toBe(button("Copy"));
  });

  it("reports a copy that worked", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    clipboard(writeText);
    await show();
    await click(button("Copy"));
    expect(writeText).toHaveBeenCalledWith("seedpod_abc");
    expect(screen.getByRole("status").textContent).toBe("Copied.");
  });

  it("reports a refused clipboard and selects the text", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    await show();
    await click(button("Copy"));
    expect(screen.getByRole("status").textContent).toContain("Could not copy");
    const box = screen.getByRole("textbox");
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, box.value.length]);
    expect(document.activeElement).toBe(box);
  });

  it("only Done and the close button close it, not Escape or the scrim", async () => {
    const onDone = vi.fn();
    await show({ onDone });
    await act(() => fireEvent.keyDown(document.activeElement, { key: "Escape" }));
    await click(document.querySelector(".sp-scrim"));
    expect(onDone).not.toHaveBeenCalled();
    await click(button("Done"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("the close button calls onClose where one is given", async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    await show({ onDone, onClose });
    await click(button("Close form"));
    expect([onClose.mock.calls.length, onDone.mock.calls.length]).toEqual([1, 0]);
    await click(button("Done"));
    expect([onClose.mock.calls.length, onDone.mock.calls.length]).toEqual([1, 1]);
  });
});
