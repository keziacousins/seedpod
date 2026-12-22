import { act, fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog.jsx";

const show = async (props) => {
  const dialog = (more) => (
    <ConfirmDialog title="Destroy dev-stack?" text="You cannot undo it." confirmLabel="Destroy cluster" onConfirm={() => {}} onClose={() => {}} {...more} />
  );
  let result;
  await act(() => {
    result = render(dialog(props));
  });
  return (next) => act(() => result.rerender(dialog(next)));
};
const button = (name) => screen.getByRole("button", { name });
const escape = () => act(() => fireEvent.keyDown(document.activeElement, { key: "Escape" }));

describe("ConfirmDialog", () => {
  it("F3: is an alert dialog named by its title and described by its text", async () => {
    await show({});
    const dialog = screen.getByRole("alertdialog", { name: "Destroy dev-stack?" });
    expect(document.getElementById(dialog.getAttribute("aria-describedby")).textContent).toBe("You cannot undo it.");
  });

  it("K3, C5: when destructive, focus starts on Cancel and the confirm button is filled red", async () => {
    await show({ destructive: true });
    expect(document.activeElement).toBe(button("Cancel"));
    expect(button("Destroy cluster").className).toContain("sp-btn-fill");
  });

  it("cancelLabel names the way out, and focus still starts there when destructive", async () => {
    await show({ destructive: true, confirmLabel: "Cancel deployment", cancelLabel: "Keep deployment" });
    expect(document.activeElement).toBe(button("Keep deployment"));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("K3: otherwise focus starts on the confirm button, which is primary", async () => {
    await show({});
    expect(document.activeElement).toBe(button("Destroy cluster"));
    expect(button("Destroy cluster").className).toContain("sp-btn-primary");
  });

  it("confirmDisabled: the confirm button is disabled and focus starts on Cancel", async () => {
    await show({ confirmDisabled: true });
    expect(button("Destroy cluster").disabled).toBe(true);
    expect(document.activeElement).toBe(button("Cancel"));
  });

  it("K3: with choices, focus starts on the first one", async () => {
    const onChange = vi.fn();
    await show({
      choices: { label: "Hours", options: [{ value: 1, label: "1 h" }, { value: 2, label: "2 h" }], value: 2, onChange, note: "Goes to 2h." },
    });
    expect(screen.getByRole("group", { name: "Hours" })).toBeTruthy();
    expect(document.activeElement).toBe(button("2 h"));
    await act(() => fireEvent.click(button("1 h")));
    expect(onChange).toHaveBeenCalledWith(1);
    expect(screen.getByText("Goes to 2h.")).toBeTruthy();
  });

  it("F7, K2: while busy it says so and cannot be closed or confirmed; F4: then it shows the error", async () => {
    const onClose = vi.fn();
    const rerender = await show({ destructive: true, onClose });
    await rerender({ destructive: true, onClose, busy: true, busyLabel: "Destroying" });
    expect(button("Destroying").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    await escape();
    expect(onClose).not.toHaveBeenCalled();
    await rerender({ destructive: true, onClose, error: "409: busy" });
    expect(screen.getByRole("alert").textContent).toBe("409: busy");
    expect(document.activeElement).toBe(button("Cancel"));
    await escape();
    expect(onClose).toHaveBeenCalled();
  });
});
