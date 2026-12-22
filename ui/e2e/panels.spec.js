import { expect, test } from "@playwright/test";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton, openScreen } from "./helpers.js";

const SCREENS = ["Cluster", "PodList", "Pod", "Logs", "Environment", "Deployment", "Offline", "Destroy"];

const box = async (locator) => (await locator.boundingBox()) || { x: 0, y: 0, width: 0, height: 0 };
const width = async (locator) => Math.round((await box(locator)).width);
const height = async (locator) => Math.round((await box(locator)).height);
const x = async (locator) => Math.round((await box(locator)).x);

for (const screen of SCREENS) {
  for (const theme of ["dark", "light"]) {
    test(`L1, C5, S7, K1: ${screen}, ${theme}`, async ({ page }) => {
      await openScreen(page, screen, theme);
      await expect(page.locator(".sp-panel").last()).toBeVisible();
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      await expectOneFilledButton(page);
      await expectAxeClean(page);
    });
  }
  for (const [w, h] of [[900, 600], [1440, 500]]) {
    test(`L1, L9: ${screen} at ${w} by ${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await openScreen(page, screen);
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
    });
  }
}

test("L7: the sizes of the shell and a panel, and the collapsed nav", async ({ page }) => {
  await openScreen(page, "Cluster");
  const nav = page.getByRole("navigation", { name: "Main" });
  expect(await width(nav)).toBe(200);
  expect(await height(page.locator(".sp-top"))).toBe(48);
  expect(await height(page.locator(".sp-head"))).toBe(56);
  expect(await height(page.locator(".sp-tabs"))).toBe(40);

  await page.getByRole("button", { name: "Collapse navigation" }).click();
  await expect.poll(() => width(nav)).toBe(56);
  await expect(nav.getByRole("link", { name: "Fleet" })).toHaveAttribute("title", "Fleet");
  await expect(nav.getByRole("button", { name: "Log out" })).toBeVisible();
  await expect(nav.getByRole("status")).toHaveText("Live");
  await expectAxeClean(page);
});

test("E5: reconnecting shows in the nav and covers nothing", async ({ page }) => {
  await openScreen(page, "Offline");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("status")).toHaveText("Reconnecting");
  await page.getByRole("link", { name: "Pods 11" }).click();
  await expect(page.getByRole("searchbox", { name: "Filter pods" })).toBeVisible();
});

test("L2, L3: the list keeps 248 px, then 44 px, and the first panel 248 px", async ({ page }) => {
  await openScreen(page, "PodList");
  const stage = page.locator("main.sp-stage");
  const panels = page.locator(".sp-panel");
  // From inside the stage's 1 px border.
  const left = async (i) => (await x(panels.nth(i))) - (await x(stage)) - 1;
  await expect.poll(() => left(0)).toBe(248);

  await panels.getByRole("button", { name: /^api/ }).click();
  await expect(panels).toHaveCount(2);
  await expect.poll(() => left(0)).toBe(44);
  await expect.poll(() => left(1)).toBe(44 + 248);
  expect(await width(page.locator(".sp-level .sp-table"))).toBe(44);
});

test("E2: the list stays as it was while panels open and close", async ({ page }) => {
  await openScreen(page, "Cluster");
  const list = page.locator(".sp-level");
  const names = () => list.locator("tbody tr").allInnerTexts();
  const close = () => page.getByRole("button", { name: "Close panel" }).click();
  await close();
  await list.getByRole("button", { name: "Name" }).click();
  const sorted = await names();
  await list.locator("tbody tr").first().click();
  await expect(page.locator(".sp-panel")).toHaveCount(1);
  await close();
  await expect(list.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
  expect(await names()).toEqual(sorted);
});

test("K2, K3: Escape closes the rightmost panel and focus goes back to the row", async ({ page }) => {
  await openScreen(page, "Cluster");
  await page.keyboard.press("Escape");
  await expect(page.locator(".sp-panel")).toHaveCount(0);

  const row = page.locator(".sp-level").getByRole("button", { name: /^dev-stack/ });
  await row.focus();
  await page.keyboard.press("Enter");
  const cluster = page.getByRole("region", { name: "dev-stack" });
  await expect(cluster).toBeFocused();

  await cluster.getByRole("link", { name: "Pods 11" }).focus();
  await page.keyboard.press("Enter");
  const podRow = cluster.getByRole("button", { name: /^web/ });
  await podRow.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "web" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.locator(".sp-panel")).toHaveCount(1);
  await expect(podRow).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sp-panel")).toHaveCount(0);
  await expect(row).toBeFocused();
});

test("K2, K3: Escape closes a dialog first, then the panel, and focus returns to Destroy", async ({ page }) => {
  await openScreen(page, "Destroy");
  const dialog = page.getByRole("alertdialog", { name: "Destroy dev-stack?" });
  const destroy = page.getByRole("button", { name: "Destroy", exact: true });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await destroy.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".sp-panel")).toHaveCount(1);
  await expect(destroy).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sp-panel")).toHaveCount(0);
});

/** What Tab reaches, in order, from the start of the page: "column: name". */
async function tabbed(page, times) {
  const reached = [];
  for (let i = 0; i < times; i++) {
    await page.keyboard.press("Tab");
    reached.push(
      await page.evaluate(() => {
        const el = document.activeElement;
        const column = el.closest(".sp-nav") ? "nav" : el.closest(".sp-level") ? "list" : "";
        const panel = el.closest("section.sp-panel")?.getAttribute("aria-label");
        return `${column || panel || "other"}: ${el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30)}`;
      }),
    );
  }
  return reached;
}

test("K1, L3: a covered panel offers only its current tab and first column to Tab", async ({ page }) => {
  await openScreen(page, "Pod");
  const covered = page.locator(".sp-panel-covered");
  await expect(covered.locator(".sp-tab:visible")).toHaveText(["Pods 11"]);
  await expect(covered.getByRole("button", { name: "Destroy" })).toBeHidden();
  const inCovered = (await tabbed(page, 80)).filter((entry) => entry.startsWith("dev-stack:"));
  expect(inCovered.length).toBeGreaterThan(11);
  expect(inCovered.filter((entry) => /Close|Destroy|Extend|snapshot|Overview|History|Needs attention/.test(entry))).toEqual([]);
});

test("L9: at 900 px the nav shows icons and a panel covers the list, which Tab cannot reach", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await openScreen(page, "Pod");
  expect(await width(page.getByRole("navigation", { name: "Main" }))).toBe(48);
  const stage = await x(page.locator("main.sp-stage"));
  for (const panel of await page.locator(".sp-panel").all()) expect((await x(panel)) - stage).toBeLessThanOrEqual(1);
  const order = await tabbed(page, 60);
  expect(order.filter((entry) => /^(list|dev-stack):/.test(entry))).toEqual([]);
  expect(order.some((entry) => entry.startsWith("api:"))).toBe(true);
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByRole("button", { name: "Destroy", exact: true })).toBeInViewport();
});

test("L1: the log follows the newest line, stops on scrolling up, and jumps back", async ({ page }) => {
  await openScreen(page, "Logs");
  const log = page.getByRole("group", { name: "Log lines" });
  const gap = () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect.poll(gap).toBeLessThan(2);
  const jump = page.getByRole("button", { name: "Jump to newest" });
  await expect(jump).toBeHidden();

  await log.hover();
  await page.mouse.wheel(0, -600);
  await expect(jump).toBeVisible();
  await page.getByRole("checkbox", { name: "Wrap" }).uncheck();
  expect(await gap()).toBeGreaterThan(100);
  await expectNoNestedScroll(page);
  await jump.click();
  await expect.poll(gap).toBeLessThan(2);
});

for (const w of [901, 1000, 1100]) {
  test(`L9: every control of the log bar is inside the window at ${w} px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 800 });
    await openScreen(page, "Logs");
    const bar = page.locator(".sp-viewbar");
    const controls = await bar.locator("button, input, select, label").all();
    expect(controls.length).toBe(9);
    for (const control of controls) await expect(control).toBeInViewport({ ratio: 1 });
    expect(await width(bar.getByRole("combobox"))).toBeGreaterThan(90);
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
  });
}

test("K1: every control of a panel header is inside the window at 901 px", async ({ page }) => {
  await page.setViewportSize({ width: 901, height: 700 });
  await openScreen(page, "Cluster");
  for (const control of await page.locator(".sp-head button").all()) await expect(control).toBeInViewport({ ratio: 1 });
});

test("a paused log keeps the line being read while old lines drop off", async ({ page }) => {
  await openScreen(page, "Logs");
  const log = page.getByRole("group", { name: "Log lines" });
  await log.hover();
  await page.mouse.wheel(0, -600);
  await expect(page.getByRole("button", { name: "Jump to newest" })).toBeVisible();
  const top = () =>
    log.evaluate((el) => {
      const row = [...el.querySelectorAll(".sp-log-line")].find((line) => line.offsetTop + line.offsetHeight > el.scrollTop);
      return { text: row.textContent, at: row.offsetTop - el.scrollTop };
    });
  await page.waitForTimeout(100); // the wheel scrolls smoothly
  const before = await top();
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(log.getByText("Request 5 after the refresh")).toBeAttached();
  expect(await top()).toEqual(before);
});

test("S7: a chosen tab does not move its neighbours", async ({ page }) => {
  await openScreen(page, "Cluster");
  const places = () => page.locator(".sp-tab").evaluateAll((tabs) => tabs.map((tab) => tab.getBoundingClientRect().x));
  const before = await places();
  await page.getByRole("link", { name: "Deployments 2" }).click();
  expect(await places()).toEqual(before);
});

test("a log of 20,000 lines opens and filters quickly", async ({ page }) => {
  await page.goto("/gallery.html?screen=Logs&theme=dark&lines=20000");
  await page.getByRole("group", { name: "Log lines" }).waitFor();
  // In the page: the work, the layout and the next frame.
  const timed = (locator, act, value) =>
    locator.evaluate(
      async (el, [kind, text]) => {
        const start = performance.now();
        if (kind === "click") el.click();
        else {
          el.value = text;
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
        return Math.round(performance.now() - start);
      },
      [act, value],
    );

  const filter = page.getByRole("searchbox", { name: "Filter lines" });
  const best = { open: Infinity, filter: Infinity, clear: Infinity };
  const keep = (name, spent) => (best[name] = Math.min(best[name], spent));
  // The best of three: a CI machine is sometimes busy for one of them, and slow code is slow in all.
  for (let turn = 0; turn < 3; turn += 1) {
    await page.getByRole("link", { name: "Overview" }).last().click();
    await expect(filter).toHaveCount(0);
    keep("open", await timed(page.getByRole("link", { name: "Logs" }), "click"));
    await expect(page.getByText("Showing the newest 2,000 of 20,000 lines.")).toBeVisible();
    keep("filter", await timed(filter, "input", "orders/1999"));
    await expect(page.locator(".sp-log-line")).toHaveCount(11);
    keep("clear", await timed(filter, "input", ""));
    await expect(page.locator(".sp-log-line")).toHaveCount(2000);
  }
  console.log(`20,000 lines, to the next frame, best of 3: open ${best.open} ms, filter ${best.filter} ms, clear ${best.clear} ms`);
  // The aim is about 100 ms; the margin is for a busy CI machine.
  for (const spent of Object.values(best)) expect(spent).toBeLessThan(250);
});
