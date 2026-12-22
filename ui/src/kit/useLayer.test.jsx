import { act, fireEvent, render, screen } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { describe, expect, it, vi } from "vitest";
import { useLayer } from "./useLayer.js";

function Layer({ name, children, ...options }) {
  const ref = useLayer(options);
  return (
    <div ref={ref} aria-label={name} data-testid={name}>
      {children}
    </div>
  );
}

const press = (key, more) => act(() => fireEvent.keyDown(document.activeElement, { key, ...more }));
const click = async (name) => {
  const button = screen.getByText(name);
  button.focus();
  await act(() => fireEvent.click(button));
};
const layer = (name) => screen.getByTestId(name);
const show = async (node) => {
  let result;
  await act(() => {
    result = render(node);
  });
  return { ...result, rerender: (next) => act(() => result.rerender(next)) };
};

describe("K3: an element that is removed", () => {
  function Page({ button }) {
    const [asking, setAsking] = useState(false);
    return (
      <Layer name="panel">
        {button && <button onClick={() => setAsking(true)}>Cancel it</button>}
        {asking && <Layer name="dialog" trap onEscape={() => setAsking(false)} />}
      </Layer>
    );
  }

  it("leaves focus on the panel when the opener goes after the dialog has closed", async () => {
    const { rerender } = await show(<Page button />);
    await click("Cancel it");
    await press("Escape");
    expect(document.activeElement).toBe(screen.getByText("Cancel it"));
    await rerender(<Page button={false} />);
    expect(document.activeElement).toBe(layer("panel"));
  });

  it("leaves focus on the panel when the opener goes while the dialog is open", async () => {
    const { rerender } = await show(<Page button />);
    await click("Cancel it");
    await rerender(<Page button={false} />);
    await press("Escape");
    expect(document.activeElement).toBe(layer("panel"));
  });
});

describe("K2: Escape", () => {
  it("goes to the top layer only: dialog, then form, then the rightmost panel", async () => {
    const closed = [];
    const close = (name) => () => closed.push(name);
    const page = (open) => (
      <div>
        {open.includes("form") && <Layer name="form" trap onEscape={close("form")} />}
        {open.includes("first") && <Layer name="first" onEscape={close("first")} />}
        {open.includes("second") && <Layer name="second" onEscape={close("second")} />}
        {open.includes("dialog") && <Layer name="dialog" trap onEscape={close("dialog")} />}
      </div>
    );
    const order = ["dialog", "form", "second", "first"];
    const { rerender } = await show(page(order));
    for (let i = 0; i < order.length; i += 1) {
      await press("Escape");
      expect(closed).toEqual(order.slice(0, i + 1));
      await rerender(page(order.slice(i + 1)));
    }
    await press("Escape");
    expect(closed).toEqual(order);
  });

  it("a layer inside another is above it, when both open at once", async () => {
    const outer = vi.fn();
    const inner = vi.fn();
    await show(
      <Layer name="outer" trap onEscape={outer}>
        <Layer name="inner" trap onEscape={inner} />
      </Layer>,
    );
    expect(document.activeElement).toBe(layer("inner"));
    await press("Escape");
    expect([outer.mock.calls.length, inner.mock.calls.length]).toEqual([0, 1]);
  });

  it("does nothing while the top layer is dirty, for the layers below too", async () => {
    const below = vi.fn();
    const form = vi.fn();
    const page = (dirty) => (
      <div>
        <Layer name="panel" onEscape={below} />
        <Layer name="form" trap dirty={dirty} onEscape={form} />
      </div>
    );
    const { rerender } = await show(page(true));
    await press("Escape");
    expect(form).not.toHaveBeenCalled();
    await rerender(page(false));
    await press("Escape");
    expect(form).toHaveBeenCalledOnce();
    expect(below).not.toHaveBeenCalled();
  });

  it("calls the newest callback, once for a key that is held down", async () => {
    const old = vi.fn();
    const now = vi.fn();
    const { rerender } = await show(<Layer name="panel" onEscape={old} />);
    await rerender(<Layer name="panel" onEscape={now} />);
    await press("Escape");
    await press("Escape", { repeat: true });
    expect(old).not.toHaveBeenCalled();
    expect(now).toHaveBeenCalledOnce();
  });

  it("is left alone when something inside the layer used it", async () => {
    const onEscape = vi.fn();
    await show(
      <Layer name="panel" onEscape={onEscape} initialFocus="input">
        <input onKeyDown={(event) => event.preventDefault()} />
      </Layer>,
    );
    await press("Escape");
    expect(onEscape).not.toHaveBeenCalled();
  });
});

describe("K3: focus moves into what opens", () => {
  it("to the layer itself by default", async () => {
    await show(<Layer name="panel" />);
    expect(document.activeElement).toBe(layer("panel"));
    expect(layer("panel").getAttribute("tabindex")).toBe("-1");
  });

  it("to what initialFocus names, by selector or by ref", async () => {
    await show(
      <Layer name="dialog" trap initialFocus="[data-cancel]">
        <button>Destroy cluster</button>
        <button data-cancel>Cancel</button>
      </Layer>,
    );
    expect(document.activeElement.textContent).toBe("Cancel");
    const ref = { current: null };
    await show(
      <Layer name="other" trap initialFocus={ref}>
        <button>One</button>
        <button ref={ref}>Two</button>
      </Layer>,
    );
    expect(document.activeElement.textContent).toBe("Two");
  });

  it("to the layer when initialFocus finds nothing", async () => {
    await show(<Layer name="panel" initialFocus="input" />);
    expect(document.activeElement).toBe(layer("panel"));
  });

  it("not to a panel that opens under a dialog", async () => {
    const page = (panel) => (
      <div>
        <Layer name="dialog" trap />
        {panel && <Layer name="panel" />}
      </div>
    );
    const { rerender } = await show(page(false));
    await rerender(page(true));
    expect(document.activeElement).toBe(layer("dialog"));
  });
});

describe("K3: focus stays inside a form or dialog", () => {
  const dialog = (
    <div>
      <button>Outside</button>
      <Layer name="dialog" trap>
        <button>First</button>
        <button disabled>Disabled</button>
        <button>Middle</button>
        <label>
          <input type="radio" name="size" /> Small
        </label>
        <label>
          <input type="radio" name="size" checked /> Large
        </label>
        <label>
          <input type="radio" name="size" /> Huge
        </label>
      </Layer>
    </div>
  );
  const chosen = () => screen.getByLabelText("Large");

  it("Tab goes round at both ends, and counts only the chosen radio button", async () => {
    await show(dialog);
    await press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(chosen());
    await press("Tab");
    expect(document.activeElement.textContent).toBe("First");
    await press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(chosen());
  });

  it("Tab in the middle is left to the browser", async () => {
    await show(dialog);
    screen.getByText("First").focus();
    let event;
    document.addEventListener("keydown", (e) => (event = e), { once: true });
    await press("Tab");
    expect(event.defaultPrevented).toBe(false);
  });

  it("focus that lands outside comes back", async () => {
    await show(dialog);
    screen.getByText("Outside").focus();
    expect(document.activeElement.textContent).toBe("First");
  });

  it("a trap with nothing to focus keeps focus on itself", async () => {
    await show(<Layer name="dialog" trap />);
    await press("Tab");
    expect(document.activeElement).toBe(layer("dialog"));
  });

  it("a panel does not trap", async () => {
    await show(
      <div>
        <button>Outside</button>
        <Layer name="panel" />
      </div>,
    );
    screen.getByText("Outside").focus();
    expect(document.activeElement.textContent).toBe("Outside");
  });
});

describe("K3: focus returns to what opened the layer", () => {
  /** A list, a panel and a dialog that open each other. `gone` removes the row that opened the panel. */
  function Page() {
    const [state, set] = useState({ panel: false, dialog: false, done: false, gone: false });
    const go = (more) => () => set({ ...state, ...more });
    return (
      <div class="sp">
        <main>
          <button>Other row</button>
          {!state.gone && <button onClick={go({ panel: true })}>Row</button>}
          {state.panel && (
            <Layer name="panel" onEscape={go({ panel: false })}>
              <button hidden={state.dialog || state.done} onClick={go({ dialog: true })}>
                Destroy
              </button>
              <button onClick={go({ panel: false })}>Close</button>
              <button onClick={go({ gone: true })}>Remove the row</button>
            </Layer>
          )}
          {state.dialog && (
            <Layer name="dialog" trap onEscape={go({ dialog: false })}>
              <button onClick={go({ dialog: false, done: true })}>Go on</button>
              <button onClick={go({ dialog: false, panel: false, gone: true })}>Close all</button>
            </Layer>
          )}
          {state.done && (
            <Layer name="done" trap>
              <button onClick={go({ done: false })}>I have copied it</button>
              <button onClick={go({ done: false, panel: false })}>Close panel too</button>
            </Layer>
          )}
        </main>
      </div>
    );
  }
  const text = () => document.activeElement.textContent;

  it("through nested layers, when the opener was away while the layer was open", async () => {
    await show(<Page />);
    await click("Row");
    await click("Destroy");
    expect(document.activeElement).toBe(layer("dialog"));
    await press("Escape");
    expect(text()).toBe("Destroy");
    await press("Escape");
    expect(text()).toBe("Row");
  });

  it("when one layer replaces another, to what opened the first", async () => {
    await show(<Page />);
    await click("Row");
    await click("Destroy");
    await click("Go on");
    expect(document.activeElement).toBe(layer("done"));
    await click("Close panel too");
    expect(text()).toBe("Row");
  });

  it("when the opener and its layer are gone, to what opened that layer", async () => {
    await show(<Page />);
    await click("Row");
    await click("Destroy");
    await click("Go on");
    await click("I have copied it");
    expect(text()).toBe("Destroy");
  });

  it("when only the opener is gone, to the layer that held it", async () => {
    const page = (button, dialog) => (
      <div>
        <button>Row</button>
        <Layer name="panel">{button && <button>Destroy</button>}</Layer>
        {dialog && <Layer name="dialog" trap />}
      </div>
    );
    const { rerender } = await show(page(true, false));
    screen.getByText("Destroy").focus();
    await rerender(page(true, true));
    await rerender(page(false, false));
    expect(document.activeElement).toBe(layer("panel"));
  });

  it("when no opener is left, to the page's main area", async () => {
    await show(<Page />);
    await click("Row");
    await click("Remove the row");
    await click("Close");
    expect(document.activeElement.tagName).toBe("MAIN");
  });

  it("when several layers close at once and the first opener is gone, to the main area", async () => {
    await show(<Page />);
    await click("Row");
    await click("Destroy");
    await click("Close all");
    expect(document.activeElement.tagName).toBe("MAIN");
  });

  it("to the panel below, when a deep link opened both and nothing had focus", async () => {
    const page = (second) => (
      <div>
        <Layer name="first" />
        {second && <Layer name="second" />}
      </div>
    );
    const { rerender } = await show(page(true));
    expect(document.activeElement).toBe(layer("second"));
    await rerender(page(false));
    expect(document.activeElement).toBe(layer("first"));
  });

  it("not when the person has already moved to something else", async () => {
    const page = (open) => (
      <div>
        <button>Row</button>
        <button>Other</button>
        {open && <Layer name="panel" />}
      </div>
    );
    const { rerender } = await show(page(false));
    screen.getByText("Row").focus();
    await rerender(page(true));
    screen.getByText("Other").focus();
    await rerender(page(false));
    expect(text()).toBe("Other");
  });
});

it("listens to the document only while a layer is open", async () => {
  const remove = vi.spyOn(document, "removeEventListener");
  const { unmount } = await show(<Layer name="panel" />);
  await act(() => unmount());
  expect(remove.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(["keydown", "focusin"]));
});
