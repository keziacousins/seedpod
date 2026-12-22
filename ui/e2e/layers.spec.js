import { expect, test } from "@playwright/test";
import { openScreen } from "./helpers.js";

test("K2 and K3: layers in a real browser, with the keyboard only", async ({ page }) => {
  await openScreen(page, "Layers");
  const button = (name) => page.getByRole("button", { name });
  const field = page.getByRole("textbox", { name: "Name" });
  const press = (key) => page.keyboard.press(key);

  await button("Open panel").focus();
  await press("Enter");
  await expect(page.getByRole("region", { name: "Panel" })).toBeFocused();
  await press("Tab");
  await press("Enter");
  await expect(field).toBeFocused();

  // Focus goes round inside the form, both ways.
  await press("Shift+Tab");
  await expect(button("Close form")).toBeFocused();
  await press("Tab");
  await expect(field).toBeFocused();

  // A form with changes stays open.
  await page.keyboard.type("build-3");
  await press("Escape");
  await expect(field).toHaveValue("build-3");

  // The dialog closes first, also while the form under it has changes.
  await press("Tab");
  await press("Enter");
  await expect(page.getByRole("alertdialog", { name: "Dialog" })).toBeFocused();
  await press("Escape");
  await expect(button("Open dialog")).toBeFocused();

  await field.fill("");
  await press("Escape");
  await expect(button("Open form")).toBeFocused();
  await press("Escape");
  await expect(button("Open panel")).toBeFocused();
});
