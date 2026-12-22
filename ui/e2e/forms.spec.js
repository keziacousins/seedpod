import { expect, test } from "@playwright/test";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton, openScreen } from "./helpers.js";

const SCREENS = ["FormPanel", "ConfirmDialog", "CreateInstance", "DestroyCluster", "ExtendTime", "CreateKey", "KeyCreated"];

const button = (page, name) => page.getByRole("button", { name, exact: true });
const textbox = (page, name) => page.getByRole("textbox", { name, exact: true });

async function rules(page) {
  await expectNoPageScroll(page);
  await expectNoNestedScroll(page);
  await expectOneFilledButton(page);
  await expectAxeClean(page);
}

for (const theme of ["dark", "light"]) {
  for (const screen of SCREENS) {
    test(`L1, C5, S7, K1: ${screen}, ${theme}`, async ({ page }) => {
      await openScreen(page, screen, theme);
      await rules(page);
    });
  }
}

for (const screen of SCREENS) {
  test(`L9: ${screen} at 900 px wide`, async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await openScreen(page, screen);
    await rules(page);
    const box = await page.locator('[data-sp-layer="modal"]').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(900);
  });
}

test("F1: the fields of a long form scroll and the head and buttons do not move", async ({ page }) => {
  await openScreen(page, "CreateKey");
  const create = button(page, "Create key");
  const title = page.getByRole("heading", { name: "Create API key" });
  const panel = await page.getByRole("dialog").boundingBox();
  expect([panel.x, panel.width, panel.height]).toEqual([680, 760, 900]);
  const before = [await create.boundingBox(), await title.boundingBox()];

  const last = page.getByRole("checkbox", { name: "kubeconfig:read" });
  await expect(last).not.toBeInViewport();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  expect([await create.boundingBox(), await title.boundingBox()]).toEqual(before);
  await rules(page);
});

test("K2, K3: focus goes into a form, stays there, and returns to the opener", async ({ page }) => {
  await openScreen(page, "CreateInstance");
  await expect(textbox(page, "Name")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page, "Open").focus();
  await page.keyboard.press("Enter");
  await expect(textbox(page, "Name")).toBeFocused();

  // Round the form, both ways.
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Close form")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Create instance")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Close form")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(button(page, "Open")).toBeFocused();
});

test("K2: a form with changes stays on Escape and on a click on the page", async ({ page }) => {
  await openScreen(page, "CreateInstance");
  await textbox(page, "Name").fill("build-3");
  await page.keyboard.press("Escape");
  await page.mouse.click(100, 400);
  await expect(textbox(page, "Name")).toHaveValue("build-3");
  await expect(textbox(page, "Name")).toBeFocused();

  await button(page, "Cancel").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("F4: Enter sends, and focus goes to the first field with an error", async ({ page }) => {
  await openScreen(page, "CreateInstance");
  await textbox(page, "Name").fill("build-3");
  await page.keyboard.press("Enter");
  const key = textbox(page, "SSH public key");
  await expect(key).toBeFocused();
  await expect(key).toHaveAttribute("aria-invalid", "true");
  await expect(key).toHaveAccessibleDescription(/Paste a public key/);
  await expect(key).toBeInViewport();
  await rules(page);
});

for (const theme of ["dark", "light"]) {
  test(`F4, F7: busy, then the API's error, with what was typed kept, ${theme}`, async ({ page }) => {
    await page.clock.install();
    await page.goto(`/gallery.html?screen=CreateInstance&theme=${theme}&fail=1`);
    await textbox(page, "Name").fill("build-3");
    await textbox(page, "SSH public key").fill("ssh-ed25519 AAAA test");
    await button(page, "Create instance").click();

    await expect(button(page, "Creating")).toBeDisabled();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeFocused();
    await rules(page);

    await page.clock.runFor(700);
    await expect(page.getByRole("alert")).toHaveText("No tart host has room for 8192 MB of memory");
    await expect(button(page, "Create instance")).toBeEnabled();
    await expect(button(page, "Create instance")).toBeFocused();
    await expect(textbox(page, "Name")).toHaveValue("build-3");
    await rules(page);

    // Enter in a field sends once, and focus stays in the field.
    await textbox(page, "Name").press("Enter");
    await page.keyboard.press("Enter");
    await expect(button(page, "Creating")).toBeDisabled();
    await expect(textbox(page, "Name")).toBeFocused();
    await page.clock.runFor(700);
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(textbox(page, "Name")).toBeFocused();
  });

  test(`K3, F7: a destroying dialog starts on Cancel, keeps focus and shows an error, ${theme}`, async ({ page }) => {
    await page.clock.install();
    await page.goto(`/gallery.html?screen=DestroyCluster&theme=${theme}&fail=1`);
    await expect(button(page, "Cancel")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(button(page, "Destroy cluster")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("checkbox", { name: "Take a snapshot first" })).toBeFocused();
    await page.keyboard.press("Space");
    await button(page, "Snapshot, then destroy").click();

    await expect(button(page, "Destroying")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toBeFocused();
    await rules(page);

    await page.clock.runFor(700);
    await expect(page.getByRole("alert")).toContainText("a deployment to it is in progress");
    await expect(button(page, "Cancel")).toBeFocused();
    await rules(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });
}

test("F2: the dialog is 460 px wide, and a choice changes what it says", async ({ page }) => {
  await openScreen(page, "ExtendTime");
  expect((await page.getByRole("alertdialog").boundingBox()).width).toBe(460);
  await expect(button(page, "2 h")).toBeFocused();
  await button(page, "8 h").click();
  await expect(page.getByText("Time left goes from 42m to 8h 42m.")).toBeVisible();
  await button(page, "Extend time").click();
  await expect(page.getByRole("status")).toHaveText("web-preview has 8h 42m left.");
});

test("F6: a new key is shown after the form, Escape keeps it, and Copy reports", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openScreen(page, "CreateKey");
  await textbox(page, "Name").fill("ci-deploy");
  await button(page, "Create key").click();
  await expect(page.getByRole("alert")).toHaveText("Choose at least one permission.");
  await page.getByRole("checkbox", { name: "clusters:read" }).check();
  await button(page, "Create key").click();

  await expect(button(page, "Copy")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.mouse.click(100, 400);
  const value = await textbox(page, "API key").inputValue();
  await button(page, "Copy").click();
  await expect(page.getByRole("status").filter({ hasText: "Copied." })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value);

  await button(page, "I have copied it").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("F6: when the clipboard is refused, the key is selected", async ({ page }) => {
  await openScreen(page, "KeyCreated", "light");
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
    document.execCommand = () => false;
  });
  await button(page, "Copy").click();
  await expect(page.getByText(/Could not copy/)).toBeVisible();
  const selected = await page.evaluate(() => {
    const el = document.activeElement;
    return el.value.slice(el.selectionStart, el.selectionEnd);
  });
  expect(selected).toContain("seedpod_all_EXAMPLE");
  await rules(page);
});
