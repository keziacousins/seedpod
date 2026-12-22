import { act, fireEvent, render, screen } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { describe, expect, it, vi } from "vitest";
import { RadioField, TextField } from "./fields.jsx";
import { FormPanel } from "./FormPanel.jsx";

const show = async (node) => {
  let result;
  await act(() => {
    result = render(node);
  });
  return result;
};
const click = (el) => act(() => fireEvent.click(el));
const escape = () => act(() => fireEvent.keyDown(document.activeElement, { key: "Escape" }));
const button = (name) => screen.getByRole("button", { name });
const name = () => screen.getByRole("textbox", { name: "Name" });

const panel = (props) => (
  <FormPanel title="Create thing" submitLabel="Create thing" busyLabel="Creating" onSubmit={() => {}} onClose={() => {}} {...props}>
    <TextField label="Name" value="" onChange={() => {}} />
  </FormPanel>
);

describe("FormPanel", () => {
  it("is a dialog with a real form, named by its title, and focus starts on the first field", async () => {
    await show(panel());
    const dialog = screen.getByRole("dialog", { name: "Create thing" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.querySelector("form")).not.toBeNull();
    expect(button("Create thing").type).toBe("submit");
    expect(document.activeElement).toBe(name());
  });

  it("has Cancel then the primary button (C5)", async () => {
    await show(panel());
    const buttons = [...document.querySelectorAll(".sp-acts button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Cancel", "Create thing"]);
    expect(buttons[1].className).toContain("sp-btn-primary");
    expect(document.querySelectorAll(".sp-btn-primary")).toHaveLength(1);
  });

  it("K2: Escape and the scrim close a clean form", async () => {
    const onClose = vi.fn();
    await show(panel({ onClose }));
    await escape();
    await click(document.querySelector(".sp-scrim"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("K2: a form with changes stays on Escape and on a scrim click; Cancel still closes it", async () => {
    const onClose = vi.fn();
    await show(panel({ onClose, dirty: true }));
    await escape();
    await click(document.querySelector(".sp-scrim"));
    expect(onClose).not.toHaveBeenCalled();
    await click(button("Cancel"));
    expect(onClose).toHaveBeenCalled();
  });

  it("F7: while busy the button says so and is disabled, and nothing sends or closes the form", async () => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    await show(panel({ busy: true, onSubmit, onClose }));
    expect(button("Creating").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    expect(button("Close form").disabled).toBe(true);
    await act(() => fireEvent.submit(document.querySelector("form")));
    await escape();
    await click(document.querySelector(".sp-scrim"));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("submitDisabled: nothing sends the form, and it can still be closed", async () => {
    const onSubmit = vi.fn();
    await show(panel({ submitDisabled: true, onSubmit }));
    await act(() => fireEvent.submit(document.querySelector("form")));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.querySelector("[data-sp-submit]").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(false);
  });

  it("F4: the API's text is shown unchanged above the buttons and announced", async () => {
    await show(panel({ error: "409: cluster 'x' <already> exists" }));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("409: cluster 'x' <already> exists");
    expect(alert.nextElementSibling.className).toBe("sp-acts");
  });

  it("after a failed submit, focus goes to the first field with an error, also a group of options", async () => {
    function Form() {
      const [errors, setErrors] = useState({});
      return (
        <FormPanel title="T" submitLabel="Save" onClose={() => {}} onSubmit={() => setErrors({ size: "Choose one." })}>
          <TextField label="Name" value="x" onChange={() => {}} />
          <RadioField
            label="Size"
            value="m"
            onChange={() => {}}
            error={errors.size}
            options={[
              { value: "s", label: "Small" },
              { value: "m", label: "Medium" },
            ]}
          />
        </FormPanel>
      );
    }
    await show(<Form />);
    button("Save").focus();
    await act(() => fireEvent.submit(document.querySelector("form")));
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Medium" }));
  });

  it("keeps what was typed when the API refuses, and goes back to the button (F4)", async () => {
    let fail;
    function Form() {
      const [value, setValue] = useState("");
      const [state, setState] = useState({ busy: false, error: "" });
      fail = () => setState({ busy: false, error: "No room" });
      return (
        <FormPanel title="T" submitLabel="Save" {...state} onClose={() => {}} onSubmit={() => setState({ busy: true, error: "" })}>
          <TextField label="Name" value={value} onChange={setValue} />
        </FormPanel>
      );
    }
    await show(<Form />);
    await act(() => fireEvent.input(name(), { target: { value: "build-3" } }));
    button("Save").focus();
    await act(() => fireEvent.submit(document.querySelector("form")));
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    await act(() => fail());
    expect(name().value).toBe("build-3");
    expect(document.activeElement).toBe(button("Save"));
  });
});
