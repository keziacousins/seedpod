import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { CheckField, RadioField, SelectField, TextArea, TextField, TickField } from "./fields.jsx";

/** The text that a screen reader reads after the name. */
const description = (el) =>
  (el.getAttribute("aria-describedby") || "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id).textContent)
    .join(" ");

const OPTIONS = [
  { value: "m", label: "Medium", detail: "4 vCPU", aside: "$0.07/h" },
  { value: "x", label: "Extra large", detail: "8 vCPU", disabledReason: "No price set" },
];

describe("fields", () => {
  it("ties the label, hint and error to the control, and marks it invalid (F4, K1)", () => {
    render(<TextField label="Name" value="a b" onChange={() => {}} hint="Lower case." error="Remove the space." />);
    const input = screen.getByRole("textbox", { name: "Name" });
    expect(description(input)).toBe("Remove the space. Lower case.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("says (optional) in the label, and gives the new value, not the event", () => {
    const onChange = vi.fn();
    render(<TextArea label="Note" optional value="" onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: "Note (optional)" });
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(input.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.input(input, { target: { value: "hello" } });
    expect(onChange).toHaveBeenCalledWith("hello");
  });

  it("F5: a select keeps a disabled option and says why in its name", () => {
    render(<SelectField label="Size" value="m" onChange={() => {}} options={OPTIONS} />);
    const option = screen.getByRole("option", { name: "Extra large: No price set" });
    expect(option.disabled).toBe(true);
  });

  it("F5: a radio field is a named group; a disabled option stays, with its reason tied to it", () => {
    const onChange = vi.fn();
    render(<RadioField label="Size" value="m" onChange={onChange} options={OPTIONS} hint="Pick one." />);
    const group = screen.getByRole("radiogroup", { name: "Size" });
    expect(group.tagName).toBe("FIELDSET");
    expect(description(group)).toBe("Pick one.");
    const off = screen.getByRole("radio", { name: "Extra large" });
    expect(off.disabled).toBe(true);
    expect(description(off)).toBe("8 vCPU No price set");
    expect(description(screen.getByRole("radio", { name: "Medium" }))).toBe("4 vCPU $0.07/h");
  });

  it("a check field gives the chosen values in the order of the options", () => {
    const onChange = vi.fn();
    const options = [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ];
    render(<CheckField label="Letters" value={["b"]} onChange={onChange} options={options} error="Choose two." />);
    expect(screen.getByRole("group", { name: "Letters" }).tagName).toBe("FIELDSET");
    const a = screen.getByRole("checkbox", { name: "A" });
    expect(a.getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(a);
    expect(onChange).toHaveBeenLastCalledWith(["a", "b"]);
  });

  it("a tick field is one labelled box with a hint", () => {
    const onChange = vi.fn();
    render(<TickField label="Take a snapshot" value={false} onChange={onChange} hint="Keeps the data." />);
    const box = screen.getByRole("checkbox", { name: "Take a snapshot" });
    expect(description(box)).toBe("Keeps the data.");
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
