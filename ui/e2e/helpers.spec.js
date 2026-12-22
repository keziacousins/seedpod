// The checks themselves: each must fail on a page that breaks its rule.
import { expect, test } from "@playwright/test";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const long = '<div style="height: 3000px">long</div>';
const area = (inside, height = 200) => `<div class="area" style="height: ${height}px; overflow: auto">${inside}</div>`;
const page = (body) => `<!doctype html><html lang="en"><title>Test</title><body style="margin: 0"><main>${body}</main>`;
const filled = '<button class="sp-btn sp-btn-primary">Save</button>';
const red = '<button class="sp-btn sp-btn-fill">Destroy</button>';

const CASES = [
  ["L1: a page that fits", expectNoPageScroll, area(long), true],
  ["L1: a page that scrolls", expectNoPageScroll, long, false],
  ["L1: scroll areas side by side", expectNoNestedScroll, area(long) + area(long), true],
  ["L1: a scroll area in another", expectNoNestedScroll, area(area(long) + long, 400), false],
  ["L1: an inner area that has nothing to scroll", expectNoNestedScroll, area(area("short") + long, 400), true],
  ["C5: one filled button", expectOneFilledButton, filled, true],
  ["C5: two filled buttons", expectOneFilledButton, filled + filled, false],
  ["C5: one on the page and one in a panel", expectOneFilledButton, `${filled}<div data-sp-layer="panel">${filled}</div>`, true],
  ["C5: two in the dialog on top", expectOneFilledButton, `<div data-sp-layer="modal">${filled}${red}</div><div data-sp-layer="panel"></div>`, false],
  ["C5: red in a dialog", expectOneFilledButton, `<div data-sp-layer="modal">${red}</div>`, true],
  ["C5: red outside a dialog", expectOneFilledButton, red, false],
  ["K1: a button with a name", expectAxeClean, "<button>Close</button>", true],
  ["K1: a button without a name", expectAxeClean, "<button></button>", false],
  ["S7: text that is too pale", expectAxeClean, '<p style="color: #999; background: #fff">Pale</p>', false],
];

for (const [name, check, body, passes] of CASES) {
  test(`${name} ${passes ? "passes" : "fails"}`, async ({ page: tab }) => {
    await tab.setContent(page(body));
    if (passes) await check(tab);
    else await expect(check(tab)).rejects.toThrow();
  });
}
