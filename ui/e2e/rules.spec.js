import { readdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton, openScreen } from "./helpers.js";

// Every gallery screen, so a new one is checked without a test of its own. These two show parts, not a screen of the app.
const PARTS = ["Foundations", "TableStates"];
const screens = readdirSync(new URL("../src/gallery/screens", import.meta.url))
  .filter((file) => file.endsWith(".jsx"))
  .map((file) => file.replace(".jsx", ""));

for (const name of screens) {
  for (const theme of ["dark", "light"]) {
    test(`${name}, ${theme}: C1, C5, K1, L1 and S7`, async ({ page }) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
      await openScreen(page, name, theme);
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      if (!PARTS.includes(name)) await expectOneFilledButton(page);
      await expectAxeClean(page);
      const styled = await page.locator("[style]").evaluateAll((all) =>
        all.flatMap((el) => [...el.style].filter((key) => !/^((min|max)-)?(width|height)$|^(left|top|right|bottom)$/.test(key))),
      );
      expect(styled, "C1: an inline style that is not a size or a position").toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
