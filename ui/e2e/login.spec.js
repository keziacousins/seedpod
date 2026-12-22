import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const ENDED = "Your key no longer works. Log in again.";
const REFUSED = { status: 401, detail: "Invalid or expired API key" };
const field = (page) => page.getByLabel("API key", { exact: true });
const button = (page) => page.getByRole("button", { name: "Log in", exact: true });
const alerts = (page) => page.getByRole("alert").filter({ hasText: /\S/ });
const stored = (page) => page.evaluate(() => localStorage.getItem("auth_token"));
const app = (page) => page.locator(".sp-app");

const seen = [];
test.beforeEach(({ page }) => {
  seen.length = 0;
  page.on("pageerror", (error) => seen.push(error.message));
});
test.afterEach(() => expect(seen).toEqual([]));

/** A key of its own, and a way to say how the demo API answers it. */
function newKey(page) {
  const key = `test-${randomUUID()}`;
  const control = async (data) => {
    const answer = await page.request.post("/demo/control", { data, headers: { Authorization: `Bearer ${key}` } });
    expect(answer.ok()).toBe(true);
  };
  return { key, control };
}

async function submit(page, key) {
  await field(page).fill(key);
  await field(page).press("Enter");
}

test.describe("the screen", () => {
  for (const theme of ["dark", "light"]) {
    test(`${theme}: one field, one button, the command; C5, K1, L1 and S7`, async ({ page }) => {
      await page.addInitScript((chosen) => localStorage.setItem("seedpod_theme", chosen), theme);
      await page.goto("/fleet");
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveAttribute("type", "password");
      await expect(field(page)).toHaveAttribute("autocomplete", "current-password");
      await expect(page.getByText("seedpod-bootstrap create-admin <username>")).toBeVisible();
      await expect(page).toHaveTitle("Log in, Seedpod");
      await expect(page.locator(`.sp.${theme}`)).toBeVisible();
      await expect(page.locator(".sp-old")).toHaveCount(0);
      await expect(alerts(page)).toHaveCount(0);
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      await expectOneFilledButton(page);
      await expectAxeClean(page);
    });
  }

  test("fits a short and narrow window", async ({ page }) => {
    await page.setViewportSize({ width: 901, height: 360 });
    await page.goto("/");
    await expect(field(page)).toBeVisible();
    await expectNoPageScroll(page);
    await button(page).scrollIntoViewIfNeeded();
    await expect(button(page)).toBeInViewport();
  });
});

test.describe("logging in", () => {
  test("a refused key: announced, kept in the field, focus there, not stored", async ({ page }) => {
    const { key, control } = newKey(page);
    await control({ fail: { "GET /api/environments": REFUSED } });
    const logged = [];
    page.on("console", (message) => logged.push(message.text()));
    await page.goto("/fleet");
    await submit(page, key);
    await expect(alerts(page)).toHaveText("Seedpod did not accept that key. Check it and try again.");
    await expect(field(page)).toHaveValue(key);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
    expect(await stored(page)).toBeNull();
    expect(urlOf(page)).toBe("/fleet");
    expect(await page.title()).not.toContain(key);
    expect(logged.join("\n")).not.toContain(key);
    await expectAxeClean(page);
    await field(page).press("x");
    await expect(alerts(page)).toHaveCount(0);
  });

  test("a server error and no answer are told apart", async ({ page }) => {
    const { key, control } = newKey(page);
    await control({ fail: { "GET /api/environments": { status: 500, detail: "Broken" } } });
    await page.goto("/fleet");
    await submit(page, key);
    await expect(alerts(page)).toHaveText("Seedpod could not check the key (HTTP 500). Try again.");
    await page.route("**/api/environments", (route) => route.abort());
    await button(page).click();
    await expect(alerts(page)).toHaveText("Seedpod did not answer. Check your connection and try again.");
    await expect(field(page)).toHaveValue(key);
    await expect(field(page)).toBeFocused();
    expect(await stored(page)).toBeNull();
  });

  test("an empty field asks for the key", async ({ page }) => {
    const requests = watchRequests(page);
    await page.goto("/fleet");
    await button(page).click();
    await expect(alerts(page)).toHaveText("Enter your API key.");
    expect(requests("GET /api/environments")).toBe(0);
  });

  test("trims the key, sends one request for two presses, and stores it only after", async ({ page }) => {
    const { key, control } = newKey(page);
    await control({ delay: { "GET /api/environments": 500 } });
    const requests = watchRequests(page);
    await page.goto("/fleet");
    await field(page).fill(`  ${key}  `);
    await field(page).press("Enter");
    await field(page).press("Enter");
    await expect(page.getByRole("button", { name: "Logging in" })).toBeDisabled();
    expect(await stored(page)).toBeNull();
    await expect(app(page)).toBeVisible();
    expect(await stored(page)).toBe(key);
    expect(requests("GET /api/environments")).toBe(1);
  });

  test("a key without clusters:read logs in, and the list says what it may not read", async ({ page }) => {
    const { key, control } = newKey(page);
    const no = { status: 403, detail: "Insufficient permissions for operation: clusters:read" };
    await control({ fail: { "GET /api/clusters": no } });
    await page.goto("/fleet");
    await submit(page, key);
    await expect(app(page)).toBeVisible();
    await expect(page.getByText(no.detail)).toBeVisible();
  });

  test("keeps a deep link", async ({ page }) => {
    await page.goto("/clusters/dev-stack/events?q=back");
    await submit(page, newKey(page).key);
    await expect(page).toHaveTitle("Events, dev-stack, Seedpod");
    expect(urlOf(page)).toBe("/clusters/dev-stack/events?q=back");
  });
});

test.describe("the end of a session", () => {
  const bothFail = { "GET /api/clusters": REFUSED, "GET /api/instances": REFUSED };
  const event = { type: "cluster_state_changed", data: {} };
  const mended = { "GET /api/clusters": null, "GET /api/instances": null, "GET /api/environments": null };

  test("shows the login with one notice, and comes back to the same address", async ({ page }) => {
    const control = await openApp(page, "/fleet?q=build");
    const key = await stored(page);
    await expect(page.locator(".sp-nav-live")).toContainText("Live");
    await control({ fail: bothFail });
    await control({ send: event });
    await expect(alerts(page)).toHaveText(ENDED);
    await expect(page.getByText(ENDED)).toHaveCount(1);
    await expect(app(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    expect(await stored(page)).toBeNull();
    expect(urlOf(page)).toBe("/fleet?q=build");
    await expectAxeClean(page);
    await page.reload();
    await expect(alerts(page)).toHaveText(ENDED);
    await control({ fail: mended });
    await submit(page, key);
    await expect(page.getByRole("searchbox", { name: "Filter fleet" })).toHaveValue("build");
    await expect(page.locator(".sp-nav-live")).toContainText("Live");
  });

  test("is noticed when the live stream is refused", async ({ page }) => {
    const control = await openApp(page, "/fleet");
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await control({ fail: { "GET /api/environments": REFUSED }, stream: "down" });
    await expect(alerts(page)).toHaveText(ENDED);
  });

  test("a revoked key whose stream the server ends leads to the login", async ({ page }) => {
    const control = await openApp(page, "/fleet");
    await expect(page.locator("tbody tr").first()).toBeVisible();
    // The stream ends, the browser connects again by itself, and is refused.
    await control({ fail: { "GET /api/events/stream": REFUSED, "GET /api/environments": REFUSED }, stream: "drop" });
    await expect(alerts(page)).toHaveText(ENDED);
    expect(await stored(page)).toBeNull();
  });

  test("a half-filled form is lost", async ({ page }) => {
    const control = await openApp(page, "/keys/create");
    await page.locator(".sp-form").getByRole("textbox", { name: "Name" }).fill("half");
    await control({ fail: { "GET /api/environments": REFUSED }, stream: "down" });
    await expect(alerts(page)).toHaveText(ENDED);
    await expect(page.locator(".sp-form")).toHaveCount(0);
  });

  test("a key without events:stream says so, and stops trying", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/fleet", { before: { permissions: ["clusters:read"] } });
    const item = page.locator(".sp-nav-live");
    await expect(item).toHaveText("No live updates");
    await expect(item).toHaveAttribute("title", /events:stream/);
    await expect(item.locator(".sp-t-idle")).toBeVisible();
    await expect(page.locator("tbody tr").first()).toBeVisible();
    const streams = requests("GET /api/events/stream");
    expect(streams).toBe(2); // the stream, and the question why it was refused
    await page.waitForTimeout(2500);
    expect(requests("GET /api/events/stream")).toBe(streams);
    await expectAxeClean(page);
    await control({ permissions: ["*"] });
    await page.getByRole("button", { name: "Log out" }).click();
    await submit(page, newKey(page).key);
    await expect(item).toHaveText("Live");
  });

  test("a server that is down is not a key without live updates", async ({ page }) => {
    const control = await openApp(page, "/fleet");
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await control({ fail: { "GET /api/environments": { status: 502, detail: "Bad gateway" } }, stream: "down" });
    await expect(page.locator(".sp-nav-live")).toHaveText("Reconnecting");
    await control({ fail: { "GET /api/environments": null }, stream: "up" });
    await expect(page.locator(".sp-nav-live")).toHaveText("Live", { timeout: 15000 });
  });

  test("a refused stream alone does not log out", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/fleet");
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await control({ stream: "down" });
    await expect.poll(() => requests("GET /api/environments")).toBeGreaterThan(0);
    await expect(app(page)).toBeVisible();
  });

  test("Log out goes to the Fleet with no filter, and has no notice", async ({ page }) => {
    await openApp(page, "/deployments?q=api");
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(field(page)).toBeFocused();
    await expect(page.getByText(ENDED)).toHaveCount(0);
    expect(await stored(page)).toBeNull();
    expect(urlOf(page)).toBe("/fleet");
    await submit(page, newKey(page).key);
    await expect(page).toHaveTitle("Fleet, Seedpod");
    await expect(page.getByRole("searchbox", { name: "Filter fleet" })).toHaveValue("");
  });

  test("waits while a new key is on screen", async ({ page }) => {
    const control = await openApp(page, "/keys/create");
    const form = page.locator(".sp-form");
    await form.getByRole("textbox", { name: "Name" }).fill("ci-new");
    await form.getByRole("checkbox", { name: "deployments:read" }).check();
    await form.getByRole("button", { name: "Create key", exact: true }).click();
    const shown = page.getByRole("dialog", { name: "Copy your new key" });
    const made = await shown.getByRole("textbox").inputValue();
    await control({ fail: { "GET /api/environments": REFUSED }, stream: "down" });
    await expect.poll(() => stored(page)).toBeNull();
    await expect(shown.getByRole("textbox")).toHaveValue(made);
    await expect(field(page)).toHaveCount(1); // the field of the new key, and no login yet
    await expect(button(page)).toHaveCount(0);
    await shown.getByRole("button", { name: "I have copied it" }).click();
    await expect(alerts(page)).toHaveText(ENDED);
    await expect(app(page)).toHaveCount(0);
  });
});

test.describe("two tabs", () => {
  async function twoTabs(page, context) {
    const control = await openApp(page, "/fleet");
    const other = await context.newPage();
    other.on("pageerror", (error) => seen.push(error.message));
    await other.goto("/deployments");
    await expect(app(other)).toBeVisible();
    return { control, other };
  }

  test("log out in one is log out in both, and log in likewise", async ({ page, context }) => {
    const { other } = await twoTabs(page, context);
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(button(other)).toBeVisible();
    await expect(other.getByText(ENDED)).toHaveCount(0);
    await submit(page, newKey(page).key);
    await expect(app(other)).toBeVisible();
    expect(urlOf(other)).toBe("/deployments");
  });

  test("a refused key says so in both", async ({ page, context }) => {
    const { control, other } = await twoTabs(page, context);
    await control({ fail: { "GET /api/environments": REFUSED }, stream: "down" });
    await expect(alerts(page)).toHaveText(ENDED);
    await expect(alerts(other)).toHaveText(ENDED);
  });
});
