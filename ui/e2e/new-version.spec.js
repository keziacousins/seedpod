import { expect, test } from "@playwright/test";
import { openApp } from "./app.js";
import { expectNoPageScroll } from "./helpers.js";

/** The demo server's page has no built script, so give it one: a script that does nothing, with the name of a version. */
async function serve(page) {
  const server = { version: "one" };
  await page.route("**/assets/index-*.js", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  await page.route(
    (url) => ["/", "/fleet"].includes(url.pathname),
    async (route) => {
      const answer = await route.fetch();
      const script = `<head><script type="module" src="/assets/index-${server.version}.js"></script>`;
      await route.fulfill({ response: answer, body: (await answer.text()).replace("<head>", script) });
    },
  );
  return server;
}

const update = (page) => page.getByRole("button", { name: "Load new version" });
/** The page is looked at again, and has the answer to its question. */
async function lookAgain(page) {
  const answer = page.waitForResponse((response) => new URL(response.url()).pathname === "/");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await (await answer).finished();
}

for (const [theme, width] of [["dark", 1440], ["light", 1440], ["dark", 900]]) {
  test(`E7: after an upgrade, an open page offers the new version (${theme}, ${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const server = await serve(page);
    await openApp(page, "/fleet", { theme });
    await lookAgain(page);
    await expect(update(page)).toHaveCount(0);

    server.version = "two";
    await lookAgain(page);
    await expect(update(page)).toBeVisible();
    await expectNoPageScroll(page);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/new-version-${theme}-${width}.png` });

    await update(page).click();
    await expect(page.locator('script[src="/assets/index-two.js"]')).toHaveCount(1);
    await page.locator(".sp-app").waitFor();
    await lookAgain(page);
    await expect(update(page)).toHaveCount(0);
    await page.unrouteAll({ behavior: "ignoreErrors" }); // a question may still be under way
  });
}
