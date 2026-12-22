import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";

/** Opens a gallery screen and waits until it is drawn, with its fonts. */
export async function openScreen(page, name, theme = "dark") {
  await page.goto(`/gallery.html?screen=${name}&theme=${theme}`);
  await page.locator(`[data-screen="${name}"]`).waitFor();
  await page.evaluate(() => document.fonts.ready);
}

/** L1: the page itself never scrolls, down or sideways. */
export async function expectNoPageScroll(page) {
  const overflow = await page.evaluate(() => {
    const el = document.scrollingElement;
    return { x: Math.max(0, el.scrollWidth - el.clientWidth), y: Math.max(0, el.scrollHeight - el.clientHeight) };
  });
  expect(overflow, "L1: the page scrolls by this many pixels").toEqual({ x: 0, y: 0 });
}

/**
 * L1: no scroll area is inside another. Only elements that really scroll now count, so use enough data. `ignore` is a
 * selector; a text area scrolls its own text and is always ignored.
 */
export async function expectNoNestedScroll(page, { ignore = "" } = {}) {
  const nested = await page.evaluate((ignored) => {
    const scrolls = (el) => {
      if (el.matches(["textarea", "select", ignored].filter(Boolean).join(","))) return false;
      const { overflowX, overflowY, visibility } = getComputedStyle(el);
      const can = (value) => value === "auto" || value === "scroll";
      return (
        visibility !== "hidden" &&
        ((can(overflowY) && el.scrollHeight > el.clientHeight + 1) ||
          (can(overflowX) && el.scrollWidth > el.clientWidth + 1))
      );
    };
    const name = (el) => `${el.localName}.${[...el.classList].join(".")}`;
    const areas = [...document.querySelectorAll("body *")].filter(scrolls);
    return areas.flatMap((inner) =>
      areas.filter((outer) => outer !== inner && outer.contains(inner)).map((outer) => `${name(inner)} in ${name(outer)}`),
    );
  }, ignore);
  expect(nested, "L1: a scroll area inside another").toEqual([]);
}

/**
 * C5: at most one filled button in the top layer, and a filled red one only in a dialog. The top layer is found as
 * `useLayer` does it: the last form or dialog, else the last panel, else the page.
 */
export async function expectOneFilledButton(page) {
  const found = await page.evaluate(() => {
    const last = (selector) => [...document.querySelectorAll(selector)].at(-1);
    const top = last('[data-sp-layer="modal"]') || last('[data-sp-layer="panel"]') || document.body;
    const shown = (el) => el.checkVisibility({ visibilityProperty: true });
    const text = (el) => el.textContent.trim() || el.getAttribute("aria-label");
    return {
      filled: [...top.querySelectorAll(".sp-btn-primary, .sp-btn-fill")].filter(shown).map(text),
      redOutsideDialog: [...document.querySelectorAll(".sp-btn-fill")]
        .filter((el) => shown(el) && !el.closest('[data-sp-layer="modal"]'))
        .map(text),
    };
  });
  expect(found.filled.length, `C5: filled buttons in the top layer: ${found.filled.join(", ")}`).toBeLessThanOrEqual(1);
  expect(found.redOutsideDialog, "C5: a filled red button outside a dialog").toEqual([]);
}

/**
 * S7 and K1: contrast, names and the other WCAG A and AA rules that axe can check. `include` limits it to one part of
 * the page. Marks and usage lines are pictures, which axe does not check for contrast.
 */
export async function expectAxeClean(page, { include } = {}) {
  let axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (include) axe = axe.include(include);
  const { violations } = await axe.analyze();
  const problems = violations.flatMap(({ id, nodes }) =>
    nodes.map((node) => `${id}: ${node.target.join(" ")}\n  ${node.failureSummary.replace(/\n/g, "\n  ")}`),
  );
  expect(problems, "axe").toEqual([]);
}
