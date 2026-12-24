import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const monthOf = (date) => date.toISOString().slice(0, 7);
const monthBefore = (n) => {
  const now = new Date();
  return monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1)));
};
const monthName = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

const months = (page) => page.getByRole("list", { name: "Cost by month" }).getByRole("listitem");
const table = (page) => page.getByRole("table", { name: "Filter items" });
const rows = (page) => table(page).locator("tbody tr");
const row = (page, name) => rows(page).filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });
const figure = (page, label) => page.locator(".sp-gauge").filter({ hasText: label });
const fact = (page, label) => page.locator(".sp-facts > div").filter({ has: page.locator(`dt:text-is("${label}")`) }).locator("dd");
const dollars = async (locator) => (await locator.allTextContents()).map((text) => Number(text.replace(/[^\d.]/g, "")));

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page, path = "/costs", options) {
  const control = await openApp(page, path, options);
  await expect(rows(page).first()).toBeVisible();
  return control;
}

test("is in the nav, with the key figures and what is counted", async ({ page }) => {
  await openApp(page, "/fleet");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Costs" }).click();
  expect(urlOf(page)).toBe("/costs");
  await expect(page).toHaveTitle("Costs, Seedpod");
  await expect(figure(page, "Spend per hour now")).toContainText(/\$0\.\d+\/h.*4 machines running/);
  await expect(figure(page, "This month so far")).toContainText(monthName(monthBefore(0)));
  await expect(figure(page, "Last month")).toContainText(monthName(monthBefore(1)));
  await expect(page.getByText("Counts droplets only, by month in UTC, so it will not equal the invoice from DigitalOcean.")).toBeVisible();
});

test("shows the months, newest first, and the chosen one below, with the month in the URL", async ({ page }) => {
  await open(page);
  await expect(months(page).first()).toContainText(monthName(monthBefore(0)));
  await expect(months(page).first().getByRole("link")).toHaveAttribute("aria-current", "true");
  const earlier = monthBefore(2);
  await months(page).filter({ hasText: monthName(earlier) }).getByRole("link").click();
  expect(urlOf(page)).toBe(`/costs?month=${earlier}`);
  await expect(page.getByRole("heading", { name: `Items in ${monthName(earlier)}` })).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
  await page.goBack();
  await expect.poll(() => urlOf(page)).toBe("/costs");
  await page.goto(`/costs?month=${monthBefore(30)}`);
  await expect(page.getByText(`Nothing ran in ${monthName(monthBefore(30))}.`).first()).toBeVisible();
});

test("splits the month, largest first, with the choice in the URL", async ({ page }) => {
  await open(page, `/costs?month=${monthBefore(1)}`);
  const bars = page.getByRole("list", { name: "Cost by environment" });
  await expect(bars.getByRole("listitem").first()).toContainText("%");
  const amounts = await dollars(bars.locator(".sp-bar-figure:nth-child(3)"));
  expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
  await page.getByRole("group", { name: "Split by" }).getByRole("button", { name: "Created by" }).click();
  expect(urlOf(page)).toBe(`/costs?month=${monthBefore(1)}&by=created_by`);
  await expect(page.getByRole("list", { name: "Cost by created by" })).toContainText("api:ci-deploy");
});

test("lists the items by cost, sorts and filters them, and keeps that in the URL", async ({ page }) => {
  await open(page);
  for (const column of ["Name", "Kind", "Environment", "Repository", "Size", "Price", "Hours", "Cost"]) {
    await expect(table(page).getByRole("columnheader", { name: column, exact: true })).toBeVisible();
  }
  const costs = await dollars(rows(page).locator("td:last-child"));
  expect(costs).toEqual([...costs].sort((a, b) => b - a));
  await expect(row(page, "web-preview")).toContainText("about $0.07143/h");
  await expect(page.getByText(/marks an estimate/)).toBeVisible();
  await expect(row(page, "laptop-build")).toHaveCount(0); // tart is not billed

  await table(page).getByRole("button", { name: "Name" }).click();
  expect(urlOf(page)).toBe("/costs?sort=name");
  await page.getByRole("searchbox", { name: "Filter items" }).fill("dev-stack");
  await expect(rows(page)).toHaveCount(1);
  expect(urlOf(page)).toBe("/costs?q=dev-stack&sort=name");
  await page.getByRole("searchbox", { name: "Filter items" }).fill("nothing at all");
  await expect(page.getByText('Nothing matches "nothing at all".')).toBeVisible();
});

test("an item with no price says so, never $0", async ({ page }) => {
  const month = monthOf(new Date(Date.now() - 66 * 86400000));
  await open(page, `/costs?month=${month}`);
  await expect(row(page, "old-import").locator("td:last-child")).toHaveText("no price");
  await expect(page.getByText(/no price, and .* not in the totals/)).toBeVisible();
});

test("a row opens the panel in the Fleet, and closing it comes back", async ({ page }) => {
  const from = `/costs?month=${monthBefore(2)}&by=repository`;
  await open(page, from);
  const name = await rows(page).first().locator("b").textContent();
  await rows(page).first().getByRole("link").click();
  const panel = page.getByRole("region", { name, exact: true });
  await expect(panel).toBeVisible();
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs.getByRole("link", { name: "Costs" })).toBeVisible();
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect.poll(() => urlOf(page)).toBe(from);
  await expect(rows(page).first()).toBeVisible();
});

test("the panel of a machine that is long gone shows its size, price and estimate", async ({ page }) => {
  await openApp(page, "/clusters/past-sales-demo");
  await expect(fact(page, "Requested size")).toHaveText("4 vCPU, 8 GB, 25 GB disk");
  await expect(fact(page, "Selected size")).toHaveText("s-4vcpu-16gb-amd, 4 vCPU, 16 GB, 200 GB disk (more memory than requested)");
  await expect(fact(page, "Price")).toHaveText("about $0.125/h");
  await expect(fact(page, "Cost so far")).toHaveText(/^about \$/);
  await expect(page.getByText(/^The price is an estimate/)).toBeVisible();
  await page.goto("/instances/past-render-7");
  await expect(fact(page, "Requested size")).toHaveText("medium, 4 vCPU, 16 GB, 80 GB disk");
  await expect(fact(page, "Price")).toHaveText("$0.125/h");
});

test("a panel still works with a server that sends no sizes", async ({ page }) => {
  await openApp(page, "/fleet", {
    before: { change: { clusters: { "dev-stack": { node_size: undefined, hourly_price: undefined, cost: undefined, billed: undefined } } } },
  });
  await page.route("**/api/clusters/dev-stack", async (route) => {
    const response = await route.fetch();
    const { node_size, hourly_price, cost, billed, price_estimated, ...old } = await response.json();
    await route.fulfill({ response, json: old });
  });
  await page.goto("/clusters/dev-stack");
  for (const label of ["Requested size", "Selected size", "Price", "Cost so far"]) await expect(fact(page, label)).toHaveText("–");
});

test("reads again every minute, quietly", async ({ page }) => {
  await page.clock.install();
  await open(page);
  const requests = watchRequests(page);
  await rows(page).first().evaluate((el) => (el.dataset.kept = "yes"));
  await page.clock.runFor(61000);
  await expect.poll(() => requests("GET /api/costs")).toBe(1);
  await expect(rows(page).first()).toHaveAttribute("data-kept", "yes");
});

test("E4: a failure says so and can be tried again", async ({ page }) => {
  const control = await openApp(page, "/costs", { before: { fail: { "/api/costs": { status: 403, detail: "Insufficient permissions" } } } });
  await expect(page.getByText("Could not load the costs")).toBeVisible();
  await expect(page.getByText("Insufficient permissions.")).toBeVisible();
  await expect(page.locator(".sp-gauge")).toHaveCount(0);
  await control({ fail: { "/api/costs": null } });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(rows(page).first()).toBeVisible();
});

test("an old answer stays when a later read fails", async ({ page }) => {
  const control = await open(page);
  await control({ fail: { "/api/costs": { status: 500, detail: "database is locked" } } });
  await months(page).nth(1).getByRole("link").click();
  await expect(page.getByText("Could not load the costs")).toBeVisible();
  await expect(months(page).first()).toBeVisible();
});

for (const theme of ["dark", "light"]) {
  test(`holds to the rules, ${theme}`, async ({ page }) => {
    await open(page, `/costs?month=${monthBefore(2)}`, { theme });
    await expectAxeClean(page);
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
    await expectOneFilledButton(page);
  });
}

for (const [width, height] of [[1194, 834], [901, 700], [900, 700]]) {
  test(`fits at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
    const sideways = await page.locator(".sp-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    await rows(page).last().scrollIntoViewIfNeeded();
    await expect(rows(page).last()).toBeInViewport();
  });
}
