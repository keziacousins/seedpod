import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

/**
 * Opens a page of the app, logged in, against the demo API. Returns `control`, which changes how that API behaves for
 * this test only (see `control` in `demo/world.js`) and returns what it says. `before` is a first change, made before the page opens.
 */
export async function openApp(page, path, { theme = "dark", before } = {}) {
  const key = `test-${randomUUID()}`;
  const control = async (data) => {
    const answer = await page.request.post("/demo/control", { data, headers: { Authorization: `Bearer ${key}` } });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  };
  if (before) await control(before);
  // Only the first time, so that a test can log out or change the theme and load the page again.
  await page.addInitScript(
    ([token, chosen]) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("auth_token", token);
      localStorage.setItem("seedpod_theme", chosen);
    },
    [key, theme],
  );
  await page.goto(path);
  await page.locator(".sp-app").waitFor();
  await page.evaluate(() => document.fonts.ready);
  return control;
}

/** Collects the paths of the API requests from now on. `requests(path)` counts those that start with it. */
export function watchRequests(page) {
  const seen = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) seen.push(`${request.method()} ${url.pathname}${url.search}`);
  });
  return (path) => seen.filter((line) => (path.includes("?") ? line : line.split("?")[0]) === path).length;
}

/** The address in the browser, without the host. */
export const urlOf = (page) => page.url().replace(/^https?:\/\/[^/]+/, "");
