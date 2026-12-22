import { expect, test } from "@playwright/test";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, openScreen } from "./helpers.js";

for (const theme of ["dark", "light"]) {
  test(`Foundations, ${theme}: L1, S7 and K1`, async ({ page }) => {
    await openScreen(page, "Foundations", theme);
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
    await expectAxeClean(page);
  });
}

test("the fonts are bundled, and nothing is loaded from another host", async ({ page, baseURL }) => {
  const hosts = new Set();
  page.on("request", (request) => hosts.add(new URL(request.url()).origin));
  await openScreen(page, "Foundations");
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family.replaceAll('"', "")),
  );
  expect(loaded).toContain("Atkinson Hyperlegible Next Variable");
  expect(loaded).toContain("Atkinson Hyperlegible Mono Variable");
  expect([...hosts]).toEqual([baseURL]);
});

test("the theme changes without a reload", async ({ page }) => {
  await openScreen(page, "Foundations", "dark");
  await page.getByRole("button", { name: "Change theme" }).click();
  await expect(page.locator('[data-screen="Foundations"]')).toHaveClass("sp light");
  await expect(page.getByRole("heading", { name: "Colour, light" })).toBeVisible();
});

test("an unknown screen lists the screens there are", async ({ page }) => {
  await openScreen(page, "Nothing");
  await expect(page.getByRole("heading")).toHaveText("There is no screen called Nothing");
  await page.getByRole("link", { name: "Foundations" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Atkinson");
});
