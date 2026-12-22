import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const row = (page, name) => page.locator("tbody tr").filter({ has: page.locator(`.sp-table-name[title^="${name},"], .sp-table-name[title="${name}"]`) });
const link = (page, name) => row(page, name).locator("a.sp-table-name");
const names = (page) => page.locator(".sp-level tbody b").allTextContents();
const group = (page, name) => page.getByRole("group", { name: "Show" }).getByRole("button", { name });
const filter = (page) => page.getByRole("searchbox", { name: "Filter fleet" });
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const list = (page) => page.locator(".sp-level .sp-table-scroll");
const live = (page) => page.locator(".sp-nav-live");

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test.describe("the list", () => {
  test("shows clusters and instances, in the groups of the reference", async ({ page }) => {
    await openApp(page, "/fleet");
    await expect(row(page, "dev-stack")).toContainText("Cluster, 3 nodes");
    expect(await names(page)).toEqual(["dev-stack", "staging", "web-preview", "orders-preview", "build-1", "build-2", "data-dev", "scratch"]);
    await group(page, /Clusters/).click();
    await expect(page.getByRole("columnheader", { name: "Repository" })).toBeVisible();
    expect(urlOf(page)).toBe("/fleet?show=clusters");
    await group(page, /Instances/).click();
    await expect(page.getByRole("columnheader", { name: "Hard limit" })).toBeVisible();
    await group(page, /Needs attention/).click();
    expect(await names(page)).toEqual(["web-preview", "scratch"]);
  });

  test("asks for destroyed clusters only in their group, and links to them by id", async ({ page }) => {
    const requests = watchRequests(page);
    await openApp(page, "/fleet");
    await expect(row(page, "dev-stack")).toBeVisible();
    expect(requests("GET /api/clusters?show_destroyed=true")).toBe(0);
    await group(page, "Destroyed").click();
    await expect(link(page, "pr-209")).toHaveAttribute("href", "/clusters/0ab7741e?show=destroyed");
    expect(requests("GET /api/clusters?show_destroyed=true")).toBe(1);
    await link(page, "pr-209").click();
    await expect(page).toHaveTitle("pr-209, Seedpod");
  });

  test("a stale cluster says so, with the reason as a tooltip", async ({ page }) => {
    await openApp(page, "/fleet", {
      before: { change: { clusters: { "dev-stack": { health_stale: true }, staging: { reconciliation_stale: true } } } },
    });
    await expect(row(page, "dev-stack")).toContainText("Health not confirmed");
    await expect(row(page, "staging")).toContainText("State not confirmed");
    await expect(row(page, "staging").getByTitle(/cannot reach the provider/)).toBeVisible();
    await group(page, /Needs attention/).click();
    expect(await names(page)).toEqual(["dev-stack", "staging", "web-preview", "scratch"]);
  });

  test("without figures it still works", async ({ page }) => {
    await openApp(page, "/fleet", { before: { fail: { "/api/metrics": { status: 403, detail: "Insufficient permissions" } } } });
    await expect(row(page, "dev-stack")).toContainText("no data");
    await expect(page.getByText("No usage figures: Insufficient permissions.")).toBeVisible();
    await link(page, "dev-stack").click();
    await expect(panel(page, "dev-stack")).toBeVisible();
  });

  test("S5: clusters that did not load are not counted as none", async ({ page }) => {
    await openApp(page, "/fleet?show=clusters", { before: { fail: { "/api/clusters": { status: 500, detail: "Broken" } } } });
    await expect(page.getByRole("alert")).toContainText("Could not load the clusters");
    await expect(page.getByRole("button", { name: "Clusters", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "All", exact: true })).toBeVisible();
    await expect(page.getByText("There are no clusters.")).toHaveCount(0);
    await expect(page.getByText("0 rows")).toHaveCount(0);
  });

  test("a key that may see one kind only sees that kind", async ({ page }) => {
    await openApp(page, "/fleet", { before: { fail: { "/api/instances": { status: 403, detail: "No permission: instances:read" } } } });
    await expect(row(page, "dev-stack")).toBeVisible();
    await expect(page.getByText("The instances are not shown: No permission: instances:read.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  });

  test("time left counts down without a request", async ({ page }) => {
    await page.clock.install();
    const requests = watchRequests(page);
    await openApp(page, "/fleet");
    const cell = row(page, "web-preview").locator("td").last();
    const before = parseInt(await cell.textContent(), 10);
    await page.clock.runFor(60000);
    await expect(cell).toHaveText(`${before - 1}m`);
    expect(requests("GET /api/clusters")).toBe(1);
  });

  test("Create instance opens over the stage, and Escape gives focus back", async ({ page }) => {
    await openApp(page, "/fleet");
    const button = page.getByRole("button", { name: "Create instance" });
    await button.click();
    await expect(page.getByRole("dialog", { name: "Create instance" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button).toBeFocused();
  });
});

test.describe("L8: the URL", () => {
  for (const [from, to] of [
    ["/", "/fleet"],
    ["/clusters", "/fleet?show=clusters"],
    ["/instances", "/fleet?show=instances"],
    ["/metrics", "/fleet"],
    ["/nothing", "/fleet"],
    ["/clusters/c7e1f0a2?tab=pods", "/clusters/c7e1f0a2/pods"],
    ["/clusters/dev-stack/pods/default/api-0/containers/api", "/clusters/dev-stack/pods/default/api-0/logs?container=api"],
  ]) {
    test(`${from} goes to ${to} and leaves no step in the history`, async ({ page }) => {
      await openApp(page, "/health");
      await page.goto(from);
      await expect.poll(() => urlOf(page)).toBe(to);
      await page.goBack();
      await expect.poll(() => urlOf(page)).toBe("/health");
    });
  }

  test("opening and closing panels never touches the list", async ({ page }) => {
    await openApp(page, "/fleet?q=extra&sort=name&dir=desc", { before: { many: 60 } });
    await expect(link(page, "extra-060")).toBeVisible();
    const requests = watchRequests(page);
    await list(page).evaluate((el) => {
      el.scrollTop = 600;
      el.dataset.same = "yes";
    });
    const same = async () => {
      await expect(list(page)).toHaveAttribute("data-same", "yes");
      expect(await list(page).evaluate((el) => el.scrollTop)).toBe(600);
      await expect(page.locator(".sp-level input")).toHaveValue("extra");
      expect((await names(page))[0]).toBe("extra-060");
    };
    await link(page, "extra-040").click();
    await expect(panel(page, "extra-040")).toBeVisible();
    expect(urlOf(page)).toBe("/instances/extra-040?q=extra&sort=name&dir=desc");
    await same();
    await panel(page, "extra-040").getByRole("link", { name: "State history" }).click();
    await expect(page).toHaveTitle("History, extra-040, Seedpod");
    await same();
    await page.keyboard.press("Escape");
    await expect(page.locator(".sp-panel")).toHaveCount(0);
    expect(urlOf(page)).toBe("/fleet?q=extra&sort=name&dir=desc");
    await same();
    expect([requests("GET /api/clusters"), requests("GET /api/instances")]).toEqual([0, 0]);
  });

  test("a cluster panel stays while its pods and tabs open, and Back undoes one step at a time", async ({ page }) => {
    const requests = watchRequests(page);
    await openApp(page, "/fleet");
    await link(page, "dev-stack").click();
    const cluster = page.locator(".sp-slot-1 .sp-panel");
    await cluster.evaluate((el) => (el.dataset.same = "yes"));
    await panel(page, "dev-stack").getByRole("link", { name: /^Pods/ }).click();
    await expect(page).toHaveTitle("Pods, dev-stack, Seedpod");
    // Go by a link that is not in the list, as a page elsewhere would.
    await page.evaluate(() => {
      const a = Object.assign(document.createElement("a"), { href: "/clusters/dev-stack/pods/default/api-6d9f7c8b5-x2k4q" });
      document.body.append(a);
      a.click();
      a.remove();
    });
    await expect(panel(page, "api")).toBeVisible();
    await expect(page).toHaveTitle("api, dev-stack, Seedpod");
    await expect(cluster).toHaveAttribute("data-same", "yes");
    expect(requests("GET /api/clusters/dev-stack")).toBe(1);

    await page.goBack();
    await expect(panel(page, "api")).toHaveCount(0);
    expect(urlOf(page)).toBe("/clusters/dev-stack/pods");
    await page.goBack();
    expect(urlOf(page)).toBe("/clusters/dev-stack");
    await expect(cluster).toHaveAttribute("data-same", "yes");
    await page.goBack();
    expect(urlOf(page)).toBe("/fleet");
    await expect(page.locator(".sp-panel")).toHaveCount(0);
    expect(requests("GET /api/clusters")).toBe(1);
  });

  test("a reload gives the same screen, and closing goes to the parent", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack/pods/default/api-6d9f7c8b5-x2k4q/logs?show=clusters&q=stack");
    for (let i = 0; i < 2; i += 1) {
      await expect(page).toHaveTitle("Logs, api, dev-stack, Seedpod");
      await expect(row(page, "dev-stack")).toHaveAttribute("aria-current", "true");
      await expect(page.locator(".sp-panel")).toHaveCount(2);
      if (!i) await page.reload();
    }
    await page.keyboard.press("Escape");
    await expect.poll(() => urlOf(page)).toBe("/clusters/dev-stack/pods?show=clusters&q=stack");
    await page.keyboard.press("Escape");
    await expect.poll(() => urlOf(page)).toBe("/fleet?show=clusters&q=stack");
  });

  test("typing and sorting add no steps to the history", async ({ page }) => {
    await openApp(page, "/health");
    await page.getByRole("link", { name: "Fleet" }).click();
    await filter(page).pressSequentially("build 1");
    await expect(filter(page)).toHaveValue("build 1");
    await filter(page).fill("build");
    await page.getByRole("button", { name: "CPU", exact: true }).click();
    expect(urlOf(page)).toBe("/fleet?q=build&sort=cpu&dir=desc");
    expect(await names(page)).toEqual(["build-2", "build-1"]);
    await page.goBack();
    await expect.poll(() => urlOf(page)).toBe("/health");
  });

  test("a deep link survives logging in", async ({ page }) => {
    await openApp(page, "/fleet");
    await page.getByRole("button", { name: "Log out" }).click();
    await page.goto("/clusters/dev-stack/events");
    await page.getByPlaceholder("API Token").fill("any-key");
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveTitle("Events, dev-stack, Seedpod");
  });
});

test.describe("loading and live updates", () => {
  test('E1: the frame and the columns show at once, then "Loading", then the rows', async ({ page }) => {
    await openApp(page, "/fleet", { before: { delay: { "/api/instances": 1200 } } });
    await expect(page.getByRole("columnheader", { name: "Time left" })).toBeVisible();
    await expect(page.getByText("Loading", { exact: true })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(8);
    await expect(page.getByText("Loading", { exact: true })).toHaveCount(0);
  });

  test("E2: a state change shows by itself, and nothing else moves", async ({ page }) => {
    const control = await openApp(page, "/fleet?sort=name", { before: { many: 60 } });
    await expect(row(page, "build-1")).toContainText("Active");
    await list(page).evaluate((el) => (el.scrollTop = 40));
    await control({
      change: { instances: { "build-1": { status: "destroying" } } },
      send: { type: "instance_state_changed", data: { instance_id: "5d20b7c1", old_status: "active", new_status: "destroying" } },
    });
    await expect(row(page, "build-1")).toContainText("Destroying");
    expect(await list(page).evaluate((el) => el.scrollTop)).toBe(40);
  });

  test("E4: a failed load says why and can be tried again; a failed refresh keeps the rows", async ({ page }) => {
    const down = { "/api/clusters": { status: 500, detail: "database is locked" } };
    const control = await openApp(page, "/fleet", { before: { fail: { ...down, "/api/instances": down["/api/clusters"] } } });
    await expect(page.getByRole("alert")).toHaveText("Could not load the clusters and instances: database is locked.");
    await control({ fail: { "/api/clusters": null, "/api/instances": null } });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(row(page, "dev-stack")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);

    await control({ fail: down, send: { type: "cluster_state_changed", data: { cluster_id: "x" } } });
    await expect(page.getByRole("alert")).toHaveText("Could not load the clusters: database is locked.");
    await expect(page.getByText(/These rows are .* old/)).toBeVisible();
    await expect(row(page, "dev-stack")).toBeVisible();
  });

  test("E5: a lost connection shows in the nav, and the list is read again on return", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/fleet");
    await expect(row(page, "build-1")).toContainText("Active");
    await expect.poll(() => requests("GET /api/events/stream")).toBe(1);
    await control({ stream: "drop", change: { instances: { "build-1": { status: "failed" } } } });
    await expect(row(page, "build-1")).toContainText("Failed");
    await expect(live(page)).toHaveText("Live");
    expect(requests("GET /api/instances")).toBe(2);

    await control({ stream: "down" });
    await expect(live(page)).toHaveText("Reconnecting");
    await control({ stream: "up", change: { instances: { "build-1": { status: "active" } } } });
    await expect(live(page)).toHaveText("Live", { timeout: 10000 });
    await expect(row(page, "build-1")).toContainText("Active");
  });

  test("an item that is not there: the panel says so and the list stays", async ({ page }) => {
    await openApp(page, "/clusters/nothing");
    await expect(panel(page, "nothing")).toContainText("Could not load this cluster");
    await expect(row(page, "dev-stack")).toBeVisible();
  });
});

test.describe("the shell", () => {
  test("remembers the theme and the collapsed nav, and old pages follow the theme", async ({ page }) => {
    await openApp(page, "/deployments");
    const ground = () => page.locator(".sp-old").evaluate((el) => getComputedStyle(el).backgroundColor);
    const dark = await ground();
    await page.getByRole("button", { name: "Light theme" }).click();
    await page.getByRole("button", { name: "Collapse navigation" }).click();
    expect(await ground()).not.toBe(dark);
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand navigation" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Dark theme" })).toBeVisible();
  });

  test("the nav and the links of old pages lead to the Fleet page and back", async ({ page }) => {
    await openApp(page, "/fleet");
    await page.getByRole("link", { name: "Deployments" }).click();
    await expect(page).toHaveTitle("Deployments, Seedpod");
    await page.locator('.sp-old a[href="/clusters/c7e1f0a2"], .sp-old :text("c7e1f0a2")').first().click();
    await expect.poll(() => urlOf(page)).toBe("/clusters/c7e1f0a2");
    await expect(page).toHaveTitle("dev-stack, Seedpod");
    await expect(row(page, "dev-stack")).toHaveAttribute("aria-current", "true");
  });

  test("Activity shows the live events", async ({ page }) => {
    const control = await openApp(page, "/activity");
    await expect(live(page)).toHaveText("Live");
    await expect(async () => {
      await control({ send: { type: "cluster_state_changed", data: { cluster_id: "c7e1f0a2", old_status: "active", new_status: "destroying" } } });
      await expect(page.getByText("active → destroying").first()).toBeVisible({ timeout: 500 });
    }).toPass();
    await page.getByText("active → destroying").first().click();
    await expect.poll(() => urlOf(page)).toBe("/clusters/c7e1f0a2");
  });

  for (const path of ["/deployments", "/workflows", "/snapshots", "/secrets", "/presets", "/config", "/keys", "/keys/create", "/activity", "/health"]) {
    test(`${path} opens in the shell and only the stage scrolls`, async ({ page }) => {
      await openApp(page, path);
      await expect(page.locator(".sp-old .content > *").first()).toBeVisible();
      await expectNoPageScroll(page);
    });
  }
});

for (const theme of ["dark", "light"]) {
  for (const [name, path] of [["the list", "/fleet"], ["the clusters", "/fleet?show=clusters"], ["a panel", "/clusters/dev-stack"], ["two panels", "/clusters/dev-stack/pods/default/api-6d9f7c8b5-x2k4q"]]) {
    test(`C1, C5, K1, L1 and S7: ${name}, ${theme}`, async ({ page }) => {
      await openApp(page, path, { theme, before: { many: 40, change: { clusters: { staging: { health_stale: true } } } } });
      await expect(row(page, "dev-stack")).toBeVisible();
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      await expectOneFilledButton(page);
      await expectAxeClean(page);
    });
  }
}
