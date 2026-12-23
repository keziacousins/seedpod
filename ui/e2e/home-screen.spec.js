import { expect, test } from "@playwright/test";
import { openApp } from "./app.js";

test("installed on a home screen, the whole site is the app", async ({ page }) => {
  await openApp(page, "/fleet");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await page.request.get(href)).json();
  expect(manifest).toMatchObject({ start_url: "/", scope: "/", display: "standalone" });

  const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  for (const src of [touchIcon, icon, ...manifest.icons.map((one) => one.src)]) {
    const answer = await page.request.get(src);
    expect(answer.headers()["content-type"], src).toMatch(/^image\//);
  }
});

for (const [theme, other] of [["dark", "Light theme"], ["light", "Dark theme"]]) {
  test(`the page behind the app has the colour of the ${theme} theme, and follows a change`, async ({ page }) => {
    await openApp(page, "/fleet", { theme });
    const colours = () =>
      page.evaluate(() => {
        const probe = document.querySelector(".sp").appendChild(document.createElement("i"));
        probe.style.color = "var(--ground)";
        const ground = getComputedStyle(probe).color;
        probe.remove();
        return { ground, behind: getComputedStyle(document.documentElement).backgroundColor };
      });
    const before = await colours();
    expect(before.behind).toBe(before.ground);
    await page.getByRole("button", { name: other }).click();
    const after = await colours();
    expect(after.behind).toBe(after.ground);
    expect(after.behind).not.toBe(before.behind);
  });
}
