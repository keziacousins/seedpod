import { expect, test } from "@playwright/test";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton, openScreen } from "./helpers.js";

const SCREENS = ["DataTable", "FleetList", "TableStates"];

async function expectRules(page) {
  await expectNoPageScroll(page);
  await expectNoNestedScroll(page);
  await expectOneFilledButton(page);
  await expectAxeClean(page);
}

for (const theme of ["dark", "light"]) {
  for (const screen of SCREENS) {
    test(`${screen}, ${theme}: L1, C5, S7 and K1`, async ({ page }) => {
      await openScreen(page, screen, theme);
      if (screen === "TableStates") await page.getByText("Loading", { exact: true }).waitFor();
      await expectRules(page);
    });
  }

  test(`covered lists, ${theme}: L1, C5, S7 and K1`, async ({ page }) => {
    await openScreen(page, "FleetList", theme);
    const link = page.getByRole("link", { name: /\bdev-stack\b/ }).first();
    await link.click();
    await expect(page.locator(".sp-table-names")).toBeVisible();
    await expectRules(page);
    await link.click();
    await expect(page.locator(".sp-table-marks")).toBeVisible();
    await expectRules(page);
  });
}

const box = (locator) => locator.boundingBox();
const rows = (page) => page.locator("tbody tr");
const scroller = (page) => page.locator(".sp-table-scroll");
const scrollTop = (page) => scroller(page).evaluate((el) => el.scrollTop);
const openMany = (page) => page.goto("/gallery.html?screen=FleetList&theme=dark&many=1");

test("the sizes of the reference: bar 48, header 32, rows 44, name column 248, filter 216", async ({ page }) => {
  await openScreen(page, "FleetList");
  expect((await box(page.locator(".sp-table-bar"))).height).toBe(48);
  expect((await box(page.locator("thead tr"))).height).toBe(32);
  for (const row of await rows(page).all()) expect((await box(row)).height).toBe(44);
  expect((await box(page.locator("th").first())).width).toBe(248);
  expect((await box(page.getByRole("searchbox"))).width).toBe(216);
  // Every column has room at 1440 wide, less the 200 of the nav.
  await page.setViewportSize({ width: 1240, height: 900 });
  expect(await scroller(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test("the header row stays while the rows scroll", async ({ page }) => {
  await openMany(page);
  const header = page.getByRole("columnheader", { name: "Name" });
  const before = await box(header);
  await scroller(page).evaluate((el) => (el.scrollTop = 500));
  expect(await box(header)).toEqual(before);
  expect((await box(rows(page).first())).y).toBeLessThan(before.y);
  await expectNoPageScroll(page);
  await expectNoNestedScroll(page);
});

test("E2: a refresh keeps the rows and the scroll position", async ({ page }) => {
  await openMany(page);
  await page.getByRole("button", { name: "Name" }).click();
  await scroller(page).evaluate((el) => (el.scrollTop = 500));
  await rows(page).first().evaluate((el) => (el.dataset.kept = "yes"));
  await page.evaluate(() => window.dispatchEvent(new Event("sp-refresh")));
  await expect(page.locator('table[aria-busy="true"]')).toBeAttached();
  await expect(rows(page)).toHaveCount(64);
  await expect(page.locator("table[aria-busy]")).toHaveCount(0);
  expect(await scrollTop(page)).toBe(500);
  await expect(rows(page).first()).toHaveAttribute("data-kept", "yes");
  await expect(page.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
});

test("L2, L3: each cover lays out its strip, and loses no sort, filter or scroll position", async ({ page }) => {
  await openMany(page);
  await page.getByRole("searchbox").fill("build");
  await page.getByRole("button", { name: "Name" }).click();
  await page.setViewportSize({ width: 1440, height: 400 });
  await scroller(page).evaluate((el) => (el.scrollTop = 300));
  const count = await rows(page).count();
  const target = rows(page).nth(8);
  const y = (await box(target)).y;
  const table = page.locator(".sp-table");

  const same = async () => {
    await expect(rows(page)).toHaveCount(count);
    expect(await scrollTop(page)).toBe(300);
    expect((await box(target)).y).toBe(y);
  };

  await target.click({ position: { x: 600, y: 20 } });
  await expect(table).toHaveClass(/sp-table-names/);
  await same();
  expect((await box(table)).width).toBe(248);
  expect((await box(target.locator("td").first())).width).toBeGreaterThan(220);
  await expect(page.getByRole("searchbox")).toHaveValue("build");
  await expect(page.getByRole("button", { name: "Create instance" })).toBeHidden();
  await expect(page.getByRole("group", { name: "Show" })).toBeHidden();
  await expect(page.getByRole("columnheader")).toHaveCount(1);
  await expect(page.getByRole("columnheader")).toHaveAttribute("aria-sort", "ascending");
  await expect(target).toHaveAttribute("aria-current", "true");

  await target.locator("a").click();
  await expect(table).toHaveClass(/sp-table-marks/);
  await same();
  expect((await box(table)).width).toBe(44);
  const link = target.locator("a");
  const mark = await box(link.locator("svg"));
  expect(mark.x + mark.width / 2).toBe(24);
  expect((await box(link)).width).toBeLessThanOrEqual(44);
  await expect(link).toHaveAccessibleName(/^build-/);
  await expect(page.getByRole("searchbox")).toBeHidden();
  expect(await scroller(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(table).toHaveClass("sp-table");
  await same();
  await expect(page.getByRole("searchbox")).toHaveValue("build");
});

test("a click on a row opens it, and a click with Meta opens a new tab", async ({ page, context }) => {
  await openScreen(page, "FleetList");
  const tab = context.waitForEvent("page");
  await page.getByRole("cell", { name: "Destroy scheduled" }).click({ modifiers: ["ControlOrMeta"] });
  expect((await tab).url()).toContain("#/clusters/web-preview");
  await expect(page.locator(".sp-table-names")).toHaveCount(0);
  await page.getByRole("cell", { name: "Destroy scheduled" }).click();
  await expect(page.getByRole("heading", { name: "web-preview" })).toBeVisible();
});

test("K1: a row opens from the keyboard", async ({ page }) => {
  await openScreen(page, "FleetList");
  await page.getByRole("link", { name: /staging/ }).first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "staging" })).toBeVisible();
});

test("L9: on a narrow screen every column can still be reached", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await openScreen(page, "FleetList");
  await expectNoPageScroll(page);
  await expectNoNestedScroll(page);
  await scroller(page).evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await expect(page.getByRole("columnheader", { name: "Time left" })).toBeInViewport();
});

/** For each usage cell: is its line shown, do figure and line overlap, and where does the line start. */
const usageCells = (page) =>
  page.locator(".sp-table-embed .sp-table-usage").evaluateAll((cells) =>
    cells.map((cell) => {
      const box = cell.getBoundingClientRect();
      const figure = cell.querySelector("span").getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(cell.querySelector("span"));
      const text = range.getBoundingClientRect();
      const line = cell.querySelector("svg")?.getBoundingClientRect();
      const shown = Boolean(line) && line.top < box.bottom && line.left < box.right;
      const overlap = shown && line.left < Math.max(figure.right, text.right) && line.right > figure.left;
      return { column: cell.closest("td").cellIndex, shown, overlap, x: shown ? line.left : null, cut: line && shown && line.right > box.right };
    }),
  );

test("a usage line never overlaps its figure, lines up in its column, and goes when there is no room", async ({ page }) => {
  await openScreen(page, "TableStates");
  const cells = await usageCells(page);
  expect(cells).toHaveLength(6);
  expect(cells.filter((cell) => cell.overlap || cell.cut)).toEqual([]);
  expect(cells.map((cell) => cell.shown)).toEqual([true, true, false, true, true, false]);
  for (const column of [1, 2]) {
    const starts = cells.filter((cell) => cell.column === column).map((cell) => cell.x);
    expect(new Set(starts).size, `lines of column ${column}`).toBe(1);
  }
  // At any width: squeeze the columns and look again.
  for (const width of [200, 150, 110, 90, 60]) {
    await page.locator(".sp-table-embed th").evaluateAll((heads, px) => {
      for (const head of heads.slice(1)) head.style.width = `${px}px`;
    }, width);
    expect((await usageCells(page)).filter((cell) => cell.overlap || cell.cut), `columns of ${width}px`).toEqual([]);
  }
});

/** Each short table: does it fit its box, and is every column header inside it. */
const embeds = (page) =>
  page.locator(".sp-table-embed").evaluateAll((all) =>
    all.map((embed) => {
      const box = embed.getBoundingClientRect();
      const table = embed.querySelector("table").getBoundingClientRect();
      const heads = [...embed.querySelectorAll("th button")].map((head) => head.getBoundingClientRect());
      return {
        over: Math.max(0, Math.round(table.width - embed.clientWidth)),
        hidden: heads.filter((head) => head.width < 1 || head.left < box.left || head.right > box.right).length,
      };
    }),
  );

for (const [name, count] of [["Cluster", 2], ["Pod", 1]]) {
  test(`L9: ${name}: a short table always fits its box`, async ({ page }) => {
    const fits = Array(count).fill({ over: 0, hidden: 0 });
    await openScreen(page, name);
    for (const width of [901, 1100, 1200, 1440, 700]) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 700) {
        await page.locator(".sp-table-embed .sp-table-two b").evaluateAll((all) => {
          for (const el of all) el.textContent = "a-very-long-name-with-no-space-in-it-".repeat(5);
        });
      }
      await expect.poll(() => embeds(page), `at ${width}px`).toEqual(fits);
    }
  });
}

test("a short table has the widths of its columns where there is room", async ({ page }) => {
  await openScreen(page, "Cluster");
  const nodes = page.locator(".sp-table-embed").first();
  const widths = await nodes.locator("th").evaluateAll((all) => all.map((th) => th.getBoundingClientRect().width));
  // Node 200 and four of 146, shared out over the box.
  const box = (await nodes.boundingBox()).width - 2;
  expect(widths[0]).toBeCloseTo((box * 200) / 784, 0);
});

test("K2: Escape in the filter box empties it, and the next one closes the panel", async ({ page }) => {
  await openScreen(page, "PodList");
  const box = page.getByRole("searchbox", { name: "Filter pods" });
  const panel = page.getByRole("button", { name: "Close panel" });
  await box.fill("web");
  await box.press("Escape");
  await expect(box).toHaveValue("");
  await expect(panel).toBeVisible();
  await box.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("K1: the focus ring has room around header letters, links and marks", async ({ page }) => {
  await openScreen(page, "FleetList");
  const gap = (locator, inner) =>
    locator.evaluate((el, selector) => {
      const target = el.querySelector(selector);
      return target.getBoundingClientRect().left - el.getBoundingClientRect().left;
    }, inner);
  expect(await gap(page.locator(".sp-table-sort").nth(1), "span")).toBe(6);
  const link = page.getByRole("link", { name: /dev-stack Cluster/ });
  expect(await gap(link, "svg")).toBe(6);
  await link.click();
  await link.click();
  expect(await gap(page.locator(".sp-table-name").first(), "svg")).toBe(6);
});

test("C4: the count and the action stay at the right when the bar wraps", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openScreen(page, "FleetList");
  const action = await box(page.getByRole("button", { name: "Create instance" }));
  const count = await box(page.locator(".sp-table-count"));
  expect(action.x + action.width).toBe(900 - 16);
  expect(count.x + count.width).toBe(action.x - 16);
});

const middle = ({ y, height }) => y + height / 2;
/** The first line of what a cell says. */
const firstLine = (cell) =>
  cell.evaluate((el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const text = walk.nextNode();
    if (!text) return null;
    const range = document.createRange();
    range.selectNodeContents(text);
    const { y, height } = range.getClientRects()[0];
    return { y, height };
  });

for (const screen of SCREENS.slice(0, 2)) {
  test(`${screen}, C6: every cell starts on the line of its row's name`, async ({ page }) => {
    await openScreen(page, screen);
    for (const row of (await rows(page).all()).slice(0, 8)) {
      const lines = [];
      for (const cell of await row.locator("td").all()) {
        const line = await firstLine(cell);
        if (line) lines.push(middle(line));
      }
      expect(Math.max(...lines) - Math.min(...lines)).toBeLessThanOrEqual(1.5);
    }
  });
}

test("C6: the names stay while the list scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await openScreen(page, "FleetList");
  const name = page.locator("tbody td").first();
  const before = await box(name);
  await expect(page.locator(".sp-table-aside")).toHaveCount(0);
  await scroller(page).evaluate((el) => (el.scrollLeft = 200));
  expect((await scroller(page).evaluate((el) => el.scrollLeft))).toBeGreaterThan(50);
  expect((await box(name)).x).toBe(before.x);
  expect((await box(page.locator("th").first())).x).toBe(before.x);
  await expect(page.locator(".sp-table-aside")).toHaveCount(1);
  // What is under the name does not show through, and does not take its click.
  const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest("td, th")?.cellIndex, [before.x + before.width - 20, before.y + 20]);
  expect(top).toBe(0);
});
