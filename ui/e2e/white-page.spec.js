import { expect, test } from "@playwright/test";
import { openApp } from "./app.js";

const shell = '<!doctype html><title>Seedpod</title>';

/**
 * A browser can bring back a page whose script it no longer has: a copy from before an upgrade, or a tab that it had
 * dropped from memory. `old` pages are served first, with a script that `answer` answers; after them, the real page.
 */
async function serve(page, { old, answer }) {
  const seen = { pages: 0 };
  await page.route("**/assets/index-old.js", answer);
  await page.route(
    (url) => url.pathname === "/fleet",
    async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      const isPage = route.request().isNavigationRequest();
      const isOld = seen.pages < old;
      if (isPage) seen.pages += 1;
      await route.fulfill({ response, body: isOld ? body.replace("/src/main.jsx", "/assets/index-old.js") : body });
    },
  );
  return seen;
}

const asPage = (route) => route.fulfill({ contentType: "text/html", body: shell });
const missing = (route) => route.fulfill({ status: 404, body: "" });
const offline = (route) => route.abort();
const failed = (page) => page.getByRole("heading", { name: "Seedpod did not load" });

for (const [name, answer] of [["the page instead", asPage], ["a 404", missing], ["no answer", offline]]) {
  test(`a page whose script gets ${name} loads itself again, once`, async ({ page }) => {
    const seen = await serve(page, { old: 1, answer });
    await openApp(page, "/fleet");
    await expect(page.getByText("dev-stack").first()).toBeVisible();
    expect(seen.pages).toBe(2);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
}

for (const colorScheme of ["dark", "light"]) {
  test(`if that does not help, it says so and offers to try again (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const seen = await serve(page, { old: 2, answer: missing });
    await page.goto("/fleet");
    await expect(failed(page)).toBeVisible();
    expect(seen.pages).toBe(2);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/did-not-load-${colorScheme}.png` });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(failed(page)).toHaveCount(0);
    await expect.poll(() => seen.pages).toBe(3);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
}

test("with no connection it waits, and loads when the page is looked at again", async ({ page }) => {
  const seen = await serve(page, { old: 1, answer: offline });
  let connected = false;
  await page.route("/fleet", (route) => (route.request().isNavigationRequest() || connected ? route.fallback() : route.abort()));
  await page.goto("/fleet");
  await expect(failed(page)).toBeVisible();
  expect(seen.pages).toBe(1); // it does not leave for the browser's own error page
  connected = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => seen.pages).toBe(2);
  await expect(failed(page)).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
