import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll } from "./helpers.js";

const API = "api-6d9f7c8b5-x2k4q";
const BASE = `/clusters/dev-stack/pods/default/${API}`;
const LOG = `/api/clusters/dev-stack/pods/default/${API}/logs`;
const FOLLOW = `${LOG}/follow`;

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function openLogs(page, options) {
  const requests = watchRequests(page);
  const control = await openApp(page, `${BASE}/logs`, options);
  const pod = page.getByRole("region", { name: "api", exact: true });
  const lines = pod.locator(".sp-log-line");
  const followers = async () => (await control({})).followers;
  return { control, requests, pod, lines, followers, status: pod.locator(".sp-logs-status") };
}

/** Waits until the log is followed: the tail is there, and the server has the connection. */
async function opened({ lines, followers }) {
  await expect(lines).toHaveCount(100);
  await expect.poll(followers).toBe(1);
}

test("the log is live: new lines come by themselves, with no GET and no Refresh", async ({ page }) => {
  const view = await openLogs(page);
  await opened(view);
  await expect(view.pod.getByRole("checkbox", { name: "Follow" })).toBeChecked();
  await expect(view.pod.getByRole("button", { name: "Refresh" })).toHaveCount(0);
  await view.control({ log: { lines: ["INFO a line that is new"] } });
  await expect(view.lines.last()).toContainText("a line that is new", { timeout: 2000 });
  await expect(view.lines.last()).not.toContainText("2026-");
  await expect(view.lines).toHaveCount(101);
  expect(view.requests(`GET ${LOG}`)).toBe(0);
  expect(urlOf(page)).toBe(`${BASE}/logs`);
  await expectNoPageScroll(page);
  await expectNoNestedScroll(page);
  await expectAxeClean(page);
});

test("Follow off is one read with Refresh, is in the URL, and ends the follow", async ({ page }) => {
  const view = await openLogs(page);
  await opened(view);
  await view.pod.getByRole("checkbox", { name: "Follow" }).uncheck();
  await expect.poll(() => urlOf(page)).toBe(`${BASE}/logs?follow=0`);
  await expect(view.pod.getByRole("button", { name: "Refresh" })).toBeVisible();
  await expect.poll(view.followers).toBe(0);
  expect(view.requests(`GET ${LOG}?tail_lines=100&container=api`)).toBe(1);
  await page.reload();
  await expect(view.pod.getByRole("checkbox", { name: "Follow" })).not.toBeChecked();
  await expect(view.lines).toHaveCount(100);
  await view.pod.getByRole("checkbox", { name: "Follow" }).check();
  await expect.poll(() => urlOf(page)).toBe(`${BASE}/logs`);
  await expect.poll(view.followers).toBe(1);
});

test("a previous run is never followed", async ({ page }) => {
  const view = await openLogs(page);
  await opened(view);
  await view.pod.getByRole("checkbox", { name: "Previous run" }).check();
  await expect(view.pod.getByRole("checkbox", { name: "Follow" })).toBeDisabled();
  await expect(view.pod.getByRole("checkbox", { name: "Follow" })).not.toBeChecked();
  await expect(view.pod.getByRole("button", { name: "Refresh" })).toBeVisible();
  await expect.poll(view.followers).toBe(0);
});

test("a lost connection keeps the lines, says so, and adds only what is new", async ({ page }) => {
  const view = await openLogs(page);
  await opened(view);
  await view.control({ log: { lines: ["INFO twice", "INFO twice"] } });
  await expect(view.lines).toHaveCount(102);
  await view.control({ log: { drop: true } });
  await expect(view.status).toHaveText("Reconnecting");
  await expect(view.lines).toHaveCount(102);
  await view.control({ log: { missed: ["INFO written while away"] } });
  await expect(view.lines.last()).toContainText("written while away");
  await expect(view.status).toHaveText("");
  await expect(view.lines).toHaveCount(103); // not one line a second time
  await expect(view.lines.filter({ hasText: "twice" })).toHaveCount(2);
  expect((await view.control({})).followed.at(-1)).toContain("tail_lines=1000");
});

test("a follow that reached its time limit is opened again at once, with nothing said", async ({ page }) => {
  const view = await openLogs(page);
  await opened(view);
  await view.control({ log: { end: "time_limit" } });
  await expect.poll(async () => (await view.control({})).followed.length, { timeout: 900 }).toBe(2);
  await expect(view.status).toHaveText("");
  await expect(view.lines).toHaveCount(100);
});

for (const [reason, said] of [
  ["log_ended", "The log ended: the container has stopped."],
  ["pod_gone", "The log ended: the pod is gone."],
]) {
  test(`when the log ends (${reason}) it says which, connects again only when asked, and keeps the lines`, async ({ page }) => {
    const view = await openLogs(page);
    await opened(view);
    await view.control({ log: { lines: ["INFO bye"], end: reason } });
    await expect(view.status).toHaveText(said);
    await expect(view.lines.last()).toContainText("bye");
    await page.waitForTimeout(1500);
    expect((await view.control({})).followed).toHaveLength(1);
    await view.pod.getByRole("button", { name: "Follow again" }).click();
    await expect.poll(view.followers).toBe(1);
    await view.control({ log: { lines: ["INFO back"] } });
    await expect(view.lines.last()).toContainText("back");
    await expect(view.lines).toHaveCount(102);
    await expect(view.pod.getByRole("button", { name: "Follow again" })).toHaveCount(0);
  });
}

test("skipped lines are counted where they are missing", async ({ page }) => {
  const view = await openLogs(page);
  await opened(view);
  await view.control({ log: { skip: 1234, lines: ["INFO after the hole"] } });
  await expect(view.lines.nth(100)).toHaveText("1,234 lines were skipped here.");
  await expect(view.lines.nth(101)).toContainText("after the hole");
});

test("429 is shown with its reason and Try again, and is not tried again by itself (E4)", async ({ page }) => {
  const reason = "This key follows 5 logs already. That is the most for one key.";
  const view = await openLogs(page, { before: { fail: { [FOLLOW]: { status: 429, detail: reason } } } });
  await expect(view.pod.getByRole("alert")).toContainText(reason);
  await page.waitForTimeout(1500);
  expect(view.requests(`GET ${FOLLOW}`)).toBe(1);
  await view.control({ fail: { [FOLLOW]: null } });
  await view.pod.getByRole("button", { name: "Try again" }).click();
  await opened(view);
  await expect(view.pod.getByRole("alert")).toHaveCount(0);
});

test("a server that cannot reach the cluster is tried again, and the reason shows meanwhile", async ({ page }) => {
  const view = await openLogs(page, { before: { fail: { [FOLLOW]: { status: 502, detail: "could not reach the cluster" } } } });
  await expect(view.pod.getByRole("alert")).toContainText("could not reach the cluster.");
  await expect(view.status).toHaveText("Reconnecting");
  await expect.poll(() => view.requests(`GET ${FOLLOW}`)).toBeGreaterThan(1);
  await view.control({ fail: { [FOLLOW]: null } });
  await expect(view.lines).toHaveCount(100, { timeout: 10000 });
  await expect(view.pod.getByRole("alert")).toHaveCount(0);
});

test("leaving the tab ends the request", async ({ page }) => {
  const view = await openLogs(page);
  await opened(view);
  const failed = page.waitForEvent("requestfailed", (request) => request.url().includes("/logs/follow"));
  await view.pod.getByRole("navigation").getByRole("link", { name: "Overview" }).click();
  await failed;
  await expect.poll(view.followers).toBe(0);
});

test("a tab that is hidden for a few seconds closes the follow, and takes it up when seen", async ({ page }) => {
  await page.clock.install();
  const view = await openLogs(page);
  await opened(view);
  const hide = (state) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await hide("hidden");
  await page.clock.runFor(6000);
  await expect.poll(view.followers).toBe(0);
  await hide("visible");
  await expect.poll(view.followers).toBe(1);
  await expect(view.lines).toHaveCount(100);
});

test("a tab that opens behind another one does not keep the follow", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
  await page.clock.install();
  const view = await openLogs(page);
  await opened(view);
  await page.clock.runFor(6000);
  await expect.poll(view.followers).toBe(0);
});
