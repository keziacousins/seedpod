import { expect, test } from "@playwright/test";
import { openApp, watchRequests } from "./app.js";
import { expectNoNestedScroll, expectNoPageScroll } from "./helpers.js";

const URL = "/api/health/detailed";
const row = (page, name) => page.locator(".sp-table tbody tr").filter({ has: page.locator("b", { hasText: new RegExp(`^${name}$`) }) });

/** Answers the health with a changed body, until the next call. */
const answerWith = (page, change) =>
  page.route(`**${URL}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), ...change } });
  });

test("S2, S3, L1: shows each component that is sent", async ({ page }) => {
  await openApp(page, "/health");
  await expect(row(page, "API")).toContainText("Answering");
  await expect(row(page, "API")).toContainText("Version 2.4.2");
  await expect(row(page, "Live updates")).toContainText("Connected");
  await expect(row(page, "Database")).toContainText("API keys.");
  await expect(row(page, "Database").getByRole("img")).toHaveCount(0);
  await expect(row(page, "Work queue")).toContainText("The queue is empty.");
  await expect(row(page, "Given-up work")).toContainText("None");
  await expect(row(page, "Timers")).toContainText("Next one in 4");
  await expect(row(page, "Workflows").getByRole("link", { name: "Workflows" })).toHaveAttribute("href", "/workflows");
  await expect(row(page, "Reconciler")).toContainText("Last pass just now.");
  await expectNoPageScroll(page);
});

test("marks stopped parts and given-up work", async ({ page }) => {
  await answerWith(page, {
    executor: { running: false, pending_outbox: 3, dead_outbox: 1 },
    timers: { running: false, next_fire_at: null },
    reconciler: { running: false, last_sync: null },
  });
  await openApp(page, "/health");
  await expect(row(page, "Work queue")).toContainText("Stopped");
  await expect(row(page, "Live updates")).toContainText("Connected, but the work queue sends no changes.");
  await expect(row(page, "Given-up work")).toContainText("gave up on 1 request");
  await expect(row(page, "Timers")).toContainText("they go on costing money");
  await expect(row(page, "Reconciler")).toContainText("No pass yet.");
  await expectNoNestedScroll(page);
});

test("E4: says that the request failed, keeps the last answer as old, and recovers", async ({ page }) => {
  const control = await openApp(page, "/health");
  await expect(row(page, "Database")).toBeVisible();
  await control({ fail: { [`GET ${URL}`]: { status: 500, detail: "database is locked" } } });
  await expect(page.getByRole("alert")).toContainText("Health could not be read: database is locked.", { timeout: 8000 });
  await expect(row(page, "API")).toContainText("Failing");
  await expect(row(page, "Work queue")).toContainText("As of ");
  await control({ fail: { [`GET ${URL}`]: null } });
  await page.getByRole("button", { name: "Try again" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Filter components")).toBeFocused(); // K3
  await expect(row(page, "Work queue")).not.toContainText("As of ");
});

test("a first request that fails shows the API and the live row only", async ({ page }) => {
  await openApp(page, "/health", { before: { fail: { [`GET ${URL}`]: { status: 403, detail: "Not allowed" } } } });
  await expect(row(page, "API")).toContainText("Not allowed.");
  await expect(row(page, "Live updates")).toContainText("Connected");
  await expect(page.locator(".sp-table tbody tr")).toHaveCount(2);
});

test("E5: shows a lost live connection", async ({ page }) => {
  const control = await openApp(page, "/health");
  await expect(row(page, "Live updates")).toContainText("Connected");
  await control({ stream: "down" });
  await expect(row(page, "Live updates")).toContainText("Reconnecting");
  await control({ stream: "up" });
  await expect(row(page, "Live updates")).toContainText("Connected", { timeout: 15000 });
});

test("E2: reads every 5 seconds while the tab is visible only, and keeps the rows", async ({ page }) => {
  await page.clock.install();
  await openApp(page, "/health");
  await expect(row(page, "Database")).toBeVisible();
  const requests = watchRequests(page);
  await row(page, "Database").evaluate((el) => (el.dataset.kept = "yes"));
  await page.clock.runFor(5100);
  await expect.poll(() => requests(`GET ${URL}`)).toBe(1);
  await expect(row(page, "Database")).toHaveAttribute("data-kept", "yes");
  const visibility = (state) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await visibility("hidden");
  await page.clock.runFor(30000);
  expect(requests(`GET ${URL}`)).toBe(1);
  await visibility("visible");
  await expect.poll(() => requests(`GET ${URL}`)).toBe(2);
});

test("L9: is usable at 901 px", async ({ page }) => {
  await page.setViewportSize({ width: 901, height: 700 });
  await openApp(page, "/health");
  await expect(row(page, "Reconciler")).toBeVisible();
  await expectNoPageScroll(page);
});
