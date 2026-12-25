import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const panel = (page, name = "dev-stack") => page.getByRole("region", { name, exact: true });
const tab = (page, name) => panel(page).locator(".sp-tab", { hasText: name });
const rows = (page, name = "dev-stack") => panel(page, name).locator("tbody tr");
const fact = (scope, label) => scope.locator(".sp-facts > div").filter({ has: scope.page().locator("dt", { hasText: new RegExp(`^${label}$`) }) }).locator("dd");
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("alertdialog", { name });
const notice = (page, text) => page.locator(".sp-note").filter({ hasText: text });
const change = (slug, fields) => ({ change: { clusters: { [slug]: fields } } });

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test.describe("overview", () => {
  test("facts, usage, nodes, pods that need attention and the current deployment", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack");
    const it = panel(page);
    await expect(it.locator(".sp-head-state")).toHaveText("Active");
    await expect(fact(it, "Time left").first()).toHaveText(/^6h \d\dm$/);
    await expect(fact(it, "Repository")).toHaveText("exampleco/stack");
    await expect(fact(it, "Environment")).toHaveText("ephemeral");
    await expect(fact(it, "Provider")).toHaveText("digitalocean, ams3");
    await expect(fact(it, "Origin")).toHaveText("managed");
    await expect(fact(it, "Requested size")).toHaveText("4 vCPU, 8 GB, 25 GB disk");
    await expect(fact(it, "Selected size")).toHaveText("s-4vcpu-8gb, 4 vCPU, 8 GB, 160 GB disk");
    await expect(fact(it, "Price")).toHaveText("$0.07143/h");
    await expect(fact(it, "Cost so far")).toHaveText(/^\$\d+\.\d\d$/);
    await expect(fact(it, "Health confirmed")).toHaveText(/\d{4}, \d\d:\d\d$/);
    await expect(fact(it, "Cluster ID")).toContainText("c7e1f0a2");
    await expect(fact(it, "IP address")).toContainText("203.0.113.10");
    await expect(it.getByRole("link", { name: "dev.exampleco.test" })).toHaveAttribute("href", "https://dev.exampleco.test");
    await expect(it.getByText("Across 3 nodes")).toBeVisible();
    const requests = it.getByRole("list", { name: "Requested and used by pods" }).getByRole("listitem");
    await expect(requests).toContainText(["CPU requested", "CPU used", "Memory requested", "Memory used"]);
    await expect(requests.first()).toContainText("of 11.76 cores");
    await expect(it.getByText("1 pod requests no CPU or memory.")).toBeVisible();
    await expect(it.getByRole("table", { name: "Nodes" }).locator("tbody tr")).toHaveCount(3);
    await expect(it.getByRole("table", { name: "Pods that need attention" }).locator("tbody tr")).toHaveCount(1);
    await expect(fact(it, "Deployment")).toHaveText("4c1e9a77");
    await expect(it.getByRole("link", { name: "exampleco-stack" })).toHaveAttribute("href", "/config/profiles/exampleco-stack");
    await expect(tab(page, "Pods")).toHaveText("Pods 11");
    await expect(tab(page, "Deployments")).toHaveText("Deployments 2");
    await expect(tab(page, "State history")).toHaveText("State history 2");
    await expect(page).toHaveTitle("dev-stack, Seedpod");

    await button(it, "All 11 pods").or(it.getByRole("link", { name: "All 11 pods" })).click();
    expect(urlOf(page)).toBe("/clusters/dev-stack/pods");
  });

  test("a pod that needs attention opens", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack");
    await panel(page).getByRole("link", { name: /worker/ }).click();
    expect(urlOf(page)).toBe("/clusters/dev-stack/pods/default/worker-7f58d9cbb-bcd7p");
  });

  test("loads only what it needs", async ({ page }) => {
    const requests = watchRequests(page);
    await openApp(page, "/clusters/dev-stack/deployments");
    await expect(rows(page)).toHaveCount(2);
    expect(requests("GET /api/clusters/dev-stack/pods")).toBe(0);
    expect(requests("GET /api/clusters/dev-stack/events")).toBe(0);
    expect(requests("GET /api/snapshots/clusters/c7e1f0a2/restore-history")).toBe(0);
  });

  test("a failed cluster says why, and leads to the history", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack", { before: change("dev-stack", { status: "failed", failure_reason: "The API server stopped answering." }) });
    const it = panel(page);
    await expect(it.locator(".sp-banner").first()).toContainText("This cluster failed");
    await expect(it.locator(".sp-banner").first()).toContainText("The API server stopped answering.");
    await it.getByRole("link", { name: "See state history" }).click();
    expect(urlOf(page)).toBe("/clusters/dev-stack/history");
  });

  test("notes about old state and health", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack", { before: change("dev-stack", { health_stale: true }) });
    await expect(panel(page).locator(".sp-banner")).toContainText("Health not confirmed");
    await control(change("staging", { reconciliation_stale: true }));
    await page.goto("/clusters/staging");
    await expect(panel(page, "staging").locator(".sp-banner")).toContainText("cannot reach the provider");
    await expect(fact(panel(page, "staging"), "Time left")).toHaveText("Never");
  });

  test("a name from the profile is explained", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack", { before: change("dev-stack", { hostname_source: "profile" }) });
    await expect(panel(page).getByText("Seedpod made no DNS record for it")).toBeVisible();
  });

  test("without figures the gauges say no data", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack", { before: { fail: { "/api/metrics": { status: 403, detail: "Insufficient permissions" } } } });
    await expect(panel(page).locator(".sp-gauge-value").first()).toHaveText("no data");
    await expect(panel(page).getByText("No usage figures: Insufficient permissions.")).toBeVisible();
  });

  test("a failed pods request does not look like no pods", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack", { before: { fail: { "/api/clusters/dev-stack/pods": { status: 502, detail: "No answer" } } } });
    await expect(panel(page).getByRole("alert")).toHaveText("Could not read the pods: No answer");
    await expect(panel(page).getByText("No pod needs attention.")).toHaveCount(0);
    await tab(page, "Pods").click();
    await expect(panel(page).getByRole("alert")).toHaveText("Could not read the pods: No answer");
    await expect(panel(page).getByText("This cluster has no pods.")).toHaveCount(0);
    await control({ fail: { "/api/clusters/dev-stack/pods": null } });
    await button(panel(page), "Try again").click();
    await expect(rows(page)).toHaveCount(11);
  });
});

test.describe("tabs", () => {
  test("pods, with filter, groups and a link to each", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack/pods");
    await expect(rows(page)).toHaveCount(11);
    await expect(rows(page).first()).toContainText("118m");
    await expect(rows(page).first()).toContainText("410 MiB");
    await expect(rows(page).first()).toContainText("of 640 MiB");
    await expect(rows(page).filter({ hasText: "traefik" })).toContainText("no limit");
    await panel(page).getByRole("button", { name: /^Needs attention 1$/ }).click();
    await expect(rows(page)).toHaveCount(1);
    await panel(page).getByRole("button", { name: /^All/ }).click();
    await panel(page).getByRole("searchbox", { name: "Filter pods" }).fill("zzz");
    await expect(panel(page).getByText('Nothing matches "zzz".')).toBeVisible();
    await panel(page).getByRole("searchbox", { name: "Filter pods" }).fill("");
    await expect(rows(page).first().locator("a")).toHaveAttribute("href", "/clusters/dev-stack/pods/default/api-6d9f7c8b5-x2k4q");
  });

  test("an open pod covers the list, which keeps its filter and sort", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack/pods");
    const filter = panel(page).getByRole("searchbox", { name: "Filter pods" });
    await filter.fill("default");
    await panel(page).getByRole("button", { name: "Pod", exact: true }).click();
    await rows(page).first().locator("a").click();
    await expect(panel(page)).toHaveClass(/sp-panel-covered/);
    const selected = panel(page).locator('tr[aria-current="true"]');
    await expect(selected).toContainText("api");
    await expect(filter).toHaveValue("default");
    await expect(panel(page).getByRole("columnheader", { name: "Status" })).toBeHidden();
    await page.keyboard.press("Escape");
    expect(urlOf(page)).toBe("/clusters/dev-stack/pods");
    await expect(filter).toHaveValue("default");
    await expect(panel(page).locator("th").first()).toHaveAttribute("aria-sort", "ascending");
    await page.keyboard.press("Escape");
    expect(urlOf(page)).toBe("/fleet");
  });

  test("the pod list keeps its scroll position while covered", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 360 });
    await openApp(page, "/clusters/dev-stack/pods");
    await expect(rows(page)).toHaveCount(11);
    const scroll = panel(page).locator(".sp-table-scroll");
    await scroll.evaluate((el) => (el.scrollTop = 150));
    await rows(page).nth(5).locator("a").click();
    await expect(panel(page)).toHaveClass(/sp-panel-covered/);
    expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  });

  test("deployments, linked to their pages", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack/deployments");
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText("Current");
    await expect(rows(page).first().getByRole("link", { name: /4c1e9a77/ })).toHaveAttribute("href", "/deployments/4c1e9a77");
    await expect(rows(page).first().getByRole("link", { name: "exampleco-stack" })).toHaveAttribute("href", "/config/profiles/exampleco-stack");
    await rows(page).first().getByRole("link", { name: /4c1e9a77/ }).click();
    expect(urlOf(page)).toBe("/deployments/4c1e9a77");
  });

  test("events, warnings, and a pod behind each", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack/events");
    await expect(rows(page)).toHaveCount(5);
    await expect(tab(page, "Events")).toHaveText("Events 5");
    await panel(page).getByRole("button", { name: /^Warnings 2$/ }).click();
    await expect(rows(page)).toHaveCount(2);
    await rows(page).first().getByRole("link", { name: "Pod/worker-7f58d9cbb-bcd7p" }).click();
    expect(urlOf(page)).toBe("/clusters/dev-stack/pods/default/worker-7f58d9cbb-bcd7p");
  });

  test("state history and snapshot restores", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack/history");
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText("Active");
    await expect(rows(page).first()).toContainText("Provisioning");
    await panel(page).getByRole("button", { name: /^Snapshot restores 1$/ }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("dev-seed");
    await expect(rows(page).first()).toContainText("1/1");
    await expect(rows(page).first().locator("a")).toHaveAttribute("href", "/snapshots/s2");
  });

  test("restores that may not be read say so", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack/history", {
      before: { fail: { "/api/snapshots/clusters/c7e1f0a2/restore-history": { status: 403, detail: "No permission: snapshots:read" } } },
    });
    await expect(rows(page)).toHaveCount(2);
    await panel(page).getByRole("button", { name: /^Snapshot restores/ }).click();
    await expect(panel(page).getByRole("alert")).toContainText("No permission: snapshots:read");
  });

  test("a cluster that is not active says that pods and events cannot be read", async ({ page }) => {
    const requests = watchRequests(page);
    await openApp(page, "/clusters/orders-preview/pods");
    const it = panel(page, "orders-preview");
    await expect(it.getByText("Pods can only be read from an active cluster.")).toBeVisible();
    await it.locator(".sp-tab", { hasText: "Events" }).click();
    await expect(it.getByText("Events can only be read from an active cluster.")).toBeVisible();
    await it.locator(".sp-tab", { hasText: "Overview" }).click();
    await expect(it.getByText("Pods can only be read from an active cluster.")).toBeVisible();
    expect(requests("GET /api/clusters/orders-preview/pods")).toBe(0);
    expect(requests("GET /api/clusters/orders-preview/events")).toBe(0);
  });

  test("404 and 403 are said in the panel, and the list stays", async ({ page }) => {
    const control = await openApp(page, "/clusters/nothing");
    await expect(panel(page, "nothing")).toContainText("There is no cluster with this name or ID.");
    await expect(page.locator(".sp-level tbody tr").first()).toBeVisible();
    await control({ fail: { "/api/clusters/dev-stack": { status: 403, detail: "Key may not see this environment" } } });
    await page.goto("/clusters/dev-stack/pods");
    await expect(panel(page)).toContainText("Key may not see this environment");
    await expect(page.locator(".sp-level tbody tr").first()).toBeVisible();
  });

  test("a destroyed cluster has Rehabilitate only", async ({ page }) => {
    await openApp(page, "/clusters/0ab7741e?show=destroyed");
    const it = panel(page, "pr-209");
    await expect(it.locator(".sp-head-state")).toHaveText("Destroyed");
    await expect(button(it, "Rehabilitate")).toBeVisible();
    for (const name of ["Create snapshot", "Extend time", "Destroy"]) await expect(button(it, name)).toHaveCount(0);
  });
});

test.describe("live", () => {
  test("a change shows without a reload, and a count moves", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack/history");
    await expect(rows(page)).toHaveCount(2);
    await control({ stepMs: 100 });
    await control(change("dev-stack", { status: "failed" }));
    await control({ send: { type: "cluster_state_changed", data: { cluster_id: "c7e1f0a2" } } });
    await expect(panel(page).locator(".sp-head-state")).toHaveText("Failed");
  });

  test("workflow progress reads the pods again, for this cluster only", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/clusters/dev-stack/pods");
    await expect(rows(page)).toHaveCount(11);
    await control({ send: { type: "workflow_progress", data: { cluster_id: "3b9d2c44" } } });
    await control({ send: { type: "workflow_progress", data: { cluster_id: "c7e1f0a2" } } });
    await expect.poll(() => requests("GET /api/clusters/dev-stack/pods")).toBe(2);
    await page.waitForTimeout(200);
    expect(requests("GET /api/clusters/dev-stack/pods")).toBe(2);
  });

  test("a deployment change and a finished restore read their lists again", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/clusters/dev-stack/history");
    await expect(rows(page)).toHaveCount(2);
    const restores = "GET /api/snapshots/clusters/c7e1f0a2/restore-history";
    await control({ send: { type: "snapshot_restore_completed", data: { cluster_id: "c7e1f0a2" } } });
    await expect.poll(() => requests(restores)).toBe(2);
    await control({ send: { type: "deployment_status_changed", data: { cluster_id: "c7e1f0a2" } } });
    await expect.poll(() => requests("GET /api/clusters/dev-stack/audit")).toBe(2);
    await expect.poll(() => requests("GET /api/clusters/dev-stack/deployments")).toBe(2);
  });

  test("after a lost connection it reads again", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack");
    await expect(fact(panel(page), "Repository")).toHaveText("exampleco/stack");
    await control({ stream: "down" });
    await expect(page.locator(".sp-nav-live")).toContainText("Reconnecting");
    await control(change("dev-stack", { branch: "changed-while-away" }));
    await control({ stream: "up" });
    await expect(fact(panel(page), "Branch")).toHaveText("changed-while-away");
  });
});

test.describe("actions", () => {
  test("create snapshot: a name is needed, the API's error shows, then it works", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack");
    await button(panel(page), "Create snapshot").click();
    const form = page.getByRole("dialog", { name: "Create snapshot" });
    await expect(form).toContainText("Copies the databases of dev-stack.");
    await page.keyboard.press("Escape"); // nothing typed: the form closes, the panel stays
    await expect(form).toHaveCount(0);
    expect(urlOf(page)).toBe("/clusters/dev-stack");
    await button(panel(page), "Create snapshot").click();
    await button(form, "Create snapshot").click();
    await expect(form.getByText("Enter a name.")).toBeVisible();
    await form.getByRole("textbox", { name: "Name", exact: true }).fill("before-change");
    await page.keyboard.press("Escape");
    await expect(form).toBeVisible(); // it has changes (K2)
    await control({ fail: { "POST /api/snapshots": { status: 400, detail: "No service keeps data" } } });
    await button(form, "Create snapshot").click();
    await expect(form.getByRole("alert")).toHaveText("No service keeps data");
    await control({ fail: { "POST /api/snapshots": null }, delay: { "POST /api/snapshots": 500 } });
    await button(form, "Create snapshot").click();
    await expect(button(form, "Creating")).toBeDisabled();
    await expect(form).toHaveCount(0);
    await expect(notice(page, "Created snapshot before-change of dev-stack.")).toBeVisible();
  });

  test("extend time: shows the result, sends the hours and reads again", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack");
    await button(panel(page), "Extend time").click();
    const ask = dialog(page, "Extend dev-stack");
    for (const hours of [1, 2, 8, 24, 72, 168]) await expect(button(ask, `${hours} h`)).toBeVisible();
    await expect(button(ask, "2 h")).toHaveAttribute("aria-pressed", "true");
    await expect(ask).toContainText(/Time left goes from 6h \d\dm to 8h \d\dm\./);
    await button(ask, "24 h").click();
    await expect(ask).toContainText(/to 30h \d\dm\./);
    await control({ fail: { "POST /api/clusters/*": { status: 400, detail: "cluster c7e1f0a2 has no TTL to extend" } } });
    await button(ask, "Extend time").click();
    await expect(ask.getByRole("alert")).toHaveText("cluster c7e1f0a2 has no TTL to extend");
    await control({ fail: { "POST /api/clusters/*": null } });
    await button(ask, "Extend time").click();
    await expect(ask).toHaveCount(0);
    await expect(notice(page, "Extended the time of dev-stack by 24 h.")).toBeVisible();
    await expect(fact(panel(page), "Time left")).toHaveText(/^30h \d\dm$/);
  });

  test("destroy: focus on Cancel, Escape, an error, then the panel stays", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/clusters/dev-stack", { before: { stepMs: 1000 } });
    await button(panel(page), "Destroy").click();
    const ask = dialog(page, "Destroy dev-stack?");
    await expect(button(ask, "Cancel")).toBeFocused();
    await expect(ask).toContainText("its 3 nodes and all their data");
    await expectOneFilledButton(page);
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(button(panel(page), "Destroy")).toBeFocused();
    expect(urlOf(page)).toBe("/clusters/dev-stack");

    await button(panel(page), "Destroy").click();
    await control({ fail: { "DELETE /api/clusters/*": { status: 409, detail: "cluster c7e1f0a2: DestroyRequested is not legal" } } });
    await button(ask, "Destroy cluster").click();
    await expect(ask.getByRole("alert")).toHaveText("cluster c7e1f0a2: DestroyRequested is not legal");
    await control({ fail: { "DELETE /api/clusters/*": null } });
    await button(ask, "Destroy cluster").click();
    await expect(notice(page, "Destroying dev-stack.")).toBeVisible();
    await expect(panel(page).locator(".sp-head-state")).toHaveText("Destroying");
    await expect(panel(page).locator(".sp-head-state")).toHaveText("Destroyed");
    expect(urlOf(page)).toBe("/clusters/dev-stack");
    expect(requests("DELETE /api/clusters/c7e1f0a2")).toBe(2);
  });

  test("destroy with a snapshot first, forced for a discovered cluster", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack", { before: change("dev-stack", { origin: "discovered" }) });
    await button(panel(page), "Destroy").click();
    const ask = dialog(page, "Destroy dev-stack?");
    await expect(ask).toContainText("Seedpod did not create this cluster");
    await ask.getByRole("checkbox", { name: "Take a snapshot first" }).check();
    const sent = page.waitForRequest((request) => request.method() === "DELETE");
    await button(ask, "Snapshot, then destroy").click();
    expect((await sent).url()).toMatch(/\/api\/clusters\/c7e1f0a2\?force=true&snapshot_before_destroy=true$/);
    await expect(notice(page, "Taking a snapshot of dev-stack, then destroying it.")).toBeVisible();
  });

  test("does not offer what the server refuses or undoes: production, and time that ran out", async ({ page }) => {
    await openApp(page, "/clusters/dev-stack", { before: change("dev-stack", { environment: "production" }) });
    await button(panel(page), "Destroy").click();
    const ask = dialog(page, "Destroy dev-stack?");
    await expect(ask).toContainText("seedpodctl clusters destroy dev-stack --force");
    await expect(button(ask, "Destroy cluster")).toBeDisabled();
    await expect(ask.getByRole("checkbox")).toHaveCount(0);
  });

  test("a cluster whose time ran out can be rehabilitated, and gets an hour", async ({ page }) => {
    const past = new Date(Date.now() - 3600000).toISOString();
    await openApp(page, "/clusters/dev-stack", { before: change("dev-stack", { status: "destroy-failed", expires_at: past }) });
    await button(panel(page), "Rehabilitate").click();
    const ask = dialog(page, "Rehabilitate dev-stack?");
    await expect(ask).toContainText("Its time ran out, so it gets 1 hour from now.");
    await button(ask, "Rehabilitate").click();
    await expect(panel(page).locator(".sp-head-state")).toHaveText("Active");
    await expect(panel(page)).toContainText(/59m|1h 00m/);
  });

  test("rehabilitate: an error, then active again", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack", { before: change("dev-stack", { status: "failed" }) });
    await button(panel(page), "Rehabilitate").click();
    const ask = dialog(page, "Rehabilitate dev-stack?");
    await control({ fail: { "POST /api/clusters/*": { status: 502, detail: "The cluster does not answer" } } });
    await button(ask, "Rehabilitate").click();
    await expect(ask.getByRole("alert")).toHaveText("The cluster does not answer");
    await control({ fail: { "POST /api/clusters/*": null } });
    await button(ask, "Rehabilitate").click();
    await expect(panel(page).locator(".sp-head-state")).toHaveText("Active");
    await expect(notice(page, "Rehabilitated dev-stack.")).toBeVisible();
  });
});

for (const theme of ["dark", "light"]) {
  test(`the shared rules hold, ${theme}`, async ({ page }) => {
    await openApp(page, "/clusters/dev-stack", { theme });
    for (const [name, ready] of [["", 3], ["pods", 11], ["deployments", 2], ["events", 5], ["history", 2]]) {
      await page.goto(`/clusters/dev-stack/${name}`);
      await expect(name ? rows(page) : panel(page).getByRole("table", { name: "Nodes" }).locator("tbody tr")).toHaveCount(ready);
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      await expectOneFilledButton(page);
      await expectAxeClean(page);
    }
    await button(panel(page), "Extend time").click();
    await expectOneFilledButton(page);
    await expectAxeClean(page);
  });
}

for (const width of [1100, 901]) {
  test(`at ${width} px everything is reachable`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openApp(page, "/clusters/dev-stack");
    await expect(panel(page).getByRole("table", { name: "Nodes" }).locator("tbody tr")).toHaveCount(3);
    for (const name of ["Create snapshot", "Extend time", "Destroy"]) await expect(button(panel(page), name)).toBeInViewport();
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
    await tab(page, "Pods").click();
    await expect(rows(page)).toHaveCount(11);
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
  });
}

test.describe("create snapshot", () => {
  const form = (page) => page.getByRole("dialog", { name: "Create snapshot" });
  const open = async (page, before) => {
    await openApp(page, "/clusters/dev-stack", { before });
    await button(panel(page), "Create snapshot").click();
    await expect(form(page)).toContainText("Copies the databases of dev-stack.");
    await expect(form(page).getByLabel("Name")).toBeFocused();
    await expect(form(page).getByLabel("Cluster")).toHaveCount(0);
    await form(page).getByLabel("Name").fill("before-migration");
  };
  const send = (page) => form(page).getByRole("button", { name: "Create snapshot" }).click();

  test("says to keep the page open, and stays on the cluster", async ({ page }) => {
    await open(page, { delay: { "POST /api/snapshots": 800 } });
    await send(page);
    await expect(form(page)).toContainText("Keep this page open");
    await expect(notice(page, "Created snapshot before-migration of dev-stack.")).toBeVisible();
    await expect(form(page)).toHaveCount(0);
    expect(urlOf(page)).toBe("/clusters/dev-stack");
  });

  test("says what is not known after a failure with no reason", async ({ page }) => {
    await open(page, { fail: { "POST /api/snapshots": { status: 500, detail: "HTTP 500" } } });
    await send(page);
    await expect(form(page).getByRole("alert")).toContainText("Look for before-migration in the list");
    await expect(form(page).getByLabel("Name")).toHaveValue("before-migration");
  });

  test("tells the result after the person has left the cluster", async ({ page }) => {
    await open(page, { delay: { "POST /api/snapshots": 1200 } });
    await send(page);
    await page.getByRole("link", { name: "Deployments", exact: true }).click();
    await expect(notice(page, "Created snapshot before-migration of dev-stack.")).toBeVisible();
    expect(urlOf(page)).toBe("/deployments");
  });
});
