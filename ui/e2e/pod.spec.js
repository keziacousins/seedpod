import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const API = "api-6d9f7c8b5-x2k4q";
const WORKER = "worker-7f58d9cbb-bcd7p";
const base = (pod) => `/clusters/dev-stack/pods/default/${pod}`;
const DETAIL = `GET /api/clusters/dev-stack/pods/default/${API}`;
const panel = (page, name = "api") => page.getByRole("region", { name, exact: true });
const tab = (page, name) => panel(page).getByRole("navigation").getByRole("link", { name });
const rows = (scope, label) => scope.getByRole("table", { name: label }).locator("tbody tr");

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test("the overview has every fact, the usage, the containers, conditions, volumes and labels (L5)", async ({ page }) => {
  await openApp(page, base(API));
  const pod = panel(page);
  await expect(pod.locator(".sp-head-state")).toHaveText("Running");
  for (const [label, value] of [
    ["Full name", API],
    ["Phase", "Running"],
    ["Namespace", "default"],
    ["Node", "worker-1"],
    ["Age", "2d"],
    ["Restarts", "0"],
    ["Ready", "2/2"],
    ["Pod IP", "10.42.0.17"],
    ["Host IP", "203.0.113.10"],
  ]) {
    await expect(pod.locator(".sp-facts > div").filter({ has: page.getByText(label, { exact: true }) })).toContainText(value);
  }
  await expect(pod.locator(".sp-gauge")).toContainText(["118m", "410 MiB", "0 B"]);
  await expect(pod.locator(".sp-gauge")).toContainText(["Requested 150m, limit 700m", "Requested 320 MiB, limit 640 MiB"]);
  await expect(pod.getByRole("img", { name: "CPU, last hour" })).toBeVisible();
  await expect(pod.locator(".sp-gauge").first().locator(".sp-line-request, .sp-line-limit")).toHaveCount(2);
  await pod.getByRole("group", { name: "Usage of" }).getByRole("button", { name: "tailscale" }).click();
  await expect(pod.locator(".sp-gauge")).toContainText(["8.0m", "30.0 MiB", "0 B"]);
  await expect(pod.locator(".sp-gauge").first()).toContainText("Requested 50m, limit 200m");
  await expect(rows(pod, "Containers")).toHaveCount(2);
  const api = rows(pod, "Containers").first();
  for (const text of ["api", "Running", "Started 2d ago", "Container, 8000/TCP", "110m", "380 MiB", "api:2.14.0", "ghcr.io/exampleco"]) {
    await expect(api).toContainText(text);
  }
  await expect(rows(pod, "Conditions")).toHaveCount(2);
  await expect(rows(pod, "Volumes")).toContainText(["app-config", "api-tls", "Empty directory"]);
  await expect(pod.getByText("tier=backend")).toBeVisible();
  await expect(rows(pod, "Annotations")).toContainText(["seedpod.io/deployment"]);
  await expect(page).toHaveTitle("api, dev-stack, Seedpod");
});

test("a failed container is on top, with its reason and a button to the previous log (S6)", async ({ page }) => {
  const requests = watchRequests(page);
  await openApp(page, base(WORKER));
  const pod = panel(page, "worker");
  await expect(pod.locator(".sp-head-state")).toHaveText("CrashLoopBackOff");
  const banner = pod.locator(".sp-banner");
  await expect(banner).toContainText("Container worker: CrashLoopBackOff");
  await expect(banner).toContainText("14 restarts. back-off 5m0s restarting failed container=worker");
  await expect(rows(pod, "Containers").first()).toContainText("Init container");
  await expect(rows(pod, "Containers").first()).toContainText("Exit 0");
  await banner.getByRole("button", { name: "Show logs" }).click();
  expect(urlOf(page)).toBe(`${base(WORKER)}/logs?container=worker&previous=1`);
  await expect(pod.getByRole("checkbox", { name: "Previous run" })).toBeChecked();
  await expect(pod.locator(".sp-log-line").first()).toBeVisible();
  expect(requests(`GET /api/clusters/dev-stack/pods/default/${WORKER}/logs?tail_lines=100&container=worker&previous=true`)).toBe(1);
});

test("an image that cannot be fetched has no log, so the button goes to the events", async ({ page }) => {
  await openApp(page, base(API));
  await page.route(`**/api/clusters/dev-stack/pods/default/${API}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    Object.assign(body.pod.containers[1], { ready: false, state: { waiting: { reason: "ImagePullBackOff", message: "not found" } } });
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  const banner = panel(page).locator(".sp-banner");
  await expect(banner).toContainText("Container tailscale: ImagePullBackOff");
  await banner.getByRole("button", { name: "Show events" }).click();
  expect(urlOf(page)).toBe(`${base(API)}/events`);
});

test("a container row opens its log, and the old container address still works", async ({ page }) => {
  await openApp(page, base(API));
  const link = rows(panel(page), "Containers").nth(1).getByRole("link");
  await expect(link).toHaveAttribute("href", `${base(API)}/logs?container=tailscale`);
  await link.click();
  await expect(panel(page).getByRole("group", { name: "Container" }).getByRole("button", { name: "tailscale" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.goto(`${base(API)}/containers/tailscale?init=false`);
  await expect(panel(page).locator(".sp-log-line").first()).toBeVisible();
  expect(urlOf(page)).toBe(`${base(API)}/logs?container=tailscale`);
});

test("container, lines and previous are in the URL, and replace it (L8)", async ({ page }) => {
  const requests = watchRequests(page);
  await openApp(page, base(API));
  await tab(page, "Logs").click();
  const pod = panel(page);
  const log = `GET /api/clusters/dev-stack/pods/default/${API}/logs`;
  await expect(pod.locator(".sp-log-line")).toHaveCount(100);
  expect(requests(`${log}/follow?tail_lines=100&container=api`)).toBe(1);
  await pod.getByRole("checkbox", { name: "Follow" }).uncheck();
  await expect.poll(() => urlOf(page)).toBe(`${base(API)}/logs?follow=0`);
  await expect.poll(() => requests(`${log}?tail_lines=100&container=api`)).toBe(1);
  await pod.getByRole("combobox", { name: "Lines to load" }).selectOption("250");
  await expect(pod.locator(".sp-log-line")).toHaveCount(250);
  await pod.getByRole("group", { name: "Container" }).getByRole("button", { name: "tailscale" }).click();
  await expect.poll(() => urlOf(page)).toBe(`${base(API)}/logs?container=tailscale&follow=0&tail=250`);
  await expect.poll(() => requests(`${log}?tail_lines=250&container=tailscale`)).toBe(1);
  await page.reload();
  await expect(pod.getByRole("combobox", { name: "Lines to load" })).toHaveValue("250");
  await expect(pod.locator(".sp-log-line")).toHaveCount(250);
  await pod.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => requests(`${log}?tail_lines=250&container=tailscale`)).toBe(3);
  await page.goBack(); // one step past the tab, not through each choice
  expect(urlOf(page)).toBe(base(API));
});

test("no previous run, and a container that is not there, show in plain words", async ({ page }) => {
  await openApp(page, `${base(API)}/logs`);
  const pod = panel(page);
  await pod.getByRole("checkbox", { name: "Previous run" }).check();
  await expect(pod.getByRole("alert")).toContainText("There is no log of a previous run of api. kubectl.get_pod_logs: exited 1.");
  await pod.getByRole("checkbox", { name: "Previous run" }).uncheck();
  await expect(pod.locator(".sp-log-line").first()).toBeVisible();
  await page.goto(`${base(API)}/logs?container=nope`);
  await expect(pod.getByRole("alert")).toContainText("This pod has no container called nope.");
});

test("the environment is a list for each container, and a secret shows only its names", async ({ page }) => {
  await openApp(page, `${base(API)}/environment`);
  const pod = panel(page);
  await expect(tab(page, /Environment/)).toContainText("23");
  await expect(pod.locator("tbody tr")).toHaveCount(23);
  const row = (name) => pod.locator("tbody tr").filter({ has: page.getByText(name, { exact: true }) });
  await expect(row("DATABASE_PASSWORD")).toContainText("Secretapi-db / password");
  await expect(row("SMTP_HOST")).toContainText("Config mapapp-config / smtp-host");
  await expect(row("POD_IP")).toContainText("Fieldstatus.podIP");
  await expect(row("MEMORY_LIMIT")).toContainText("Resourcelimits.memory");
  await expect(row("SENTRY_DSN")).toContainText("(empty)");
  await pod.getByRole("group", { name: "Show" }).getByRole("button", { name: /Secrets/ }).click();
  await expect(pod.locator("tbody tr")).toHaveCount(6);
  await pod.getByRole("group", { name: "Container" }).getByRole("button", { name: "tailscale" }).click();
  await expect(pod.getByText("This container sets no variables of its own.")).toBeVisible();
});

test("what is typed into the variable filter while the pod loads stays", async ({ page }) => {
  await openApp(page, `${base(API)}/environment`, { before: { delay: { [DETAIL]: 800 } } });
  const filter = panel(page).getByRole("searchbox", { name: "Filter variables" });
  await filter.fill("DATABASE");
  await expect(panel(page).locator("tbody tr")).toHaveCount(4);
  await expect(filter).toHaveValue("DATABASE");
});

test("the events are those of this pod", async ({ page }) => {
  await openApp(page, `${base(WORKER)}/events`);
  const pod = panel(page, "worker");
  await expect(pod.locator("tbody tr")).toHaveCount(2);
  await expect(pod.locator("tbody tr").first()).toContainText("Back-off restarting failed container");
  await expect(pod.getByRole("navigation").getByRole("link", { name: /Events/ })).toContainText("2");
});

for (const name of ["overview", "logs", "environment", "events"]) {
  test(`${name} has a URL of its own, and the shared rules hold in both themes`, async ({ page }) => {
    for (const theme of ["dark", "light"]) {
      await openApp(page, name === "overview" ? base(API) : `${base(API)}/${name}`, { theme });
      const label = name[0].toUpperCase() + name.slice(1);
      await expect(tab(page, new RegExp(label))).toHaveAttribute("aria-current", "page");
      await expect(panel(page).locator(".sp-gauge-value, .sp-log-line, tbody tr").first()).toBeVisible();
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      await expectOneFilledButton(page);
      await expectAxeClean(page);
    }
  });
}

test("the failed overview holds the shared rules in both themes", async ({ page }) => {
  for (const theme of ["dark", "light"]) {
    await openApp(page, base(WORKER), { theme });
    await expect(panel(page, "worker").locator(".sp-banner")).toBeVisible();
    await expectAxeClean(page);
  }
});

test("a workflow's progress and a lost connection read the pod and its log again (E5)", async ({ page }) => {
  const requests = watchRequests(page);
  // A log that is not followed: a followed one is not read again, it is followed.
  const control = await openApp(page, `${base(API)}/logs?follow=0`);
  const log = `GET /api/clusters/dev-stack/pods/default/${API}/logs`;
  await expect(panel(page).locator(".sp-log-line").first()).toBeVisible();
  expect([requests(DETAIL), requests(log)]).toEqual([1, 1]);
  await control({ send: { type: "workflow_progress", data: { cluster_id: "other" } } });
  await control({ send: { type: "workflow_progress", data: { cluster_id: "c7e1f0a2" } } });
  await expect.poll(() => [requests(DETAIL), requests(log)]).toEqual([2, 2]);
  await control({ stream: "drop" });
  await expect.poll(() => [requests(DETAIL), requests(log)]).toEqual([3, 3]);
});

test("a pod that a redeploy took says so and offers the list", async ({ page }) => {
  const control = await openApp(page, base(API));
  const pod = panel(page);
  await expect(pod.locator(".sp-gauge").first()).toBeVisible();
  await control({ fail: { [DETAIL]: { status: 404, detail: `pod '${API}' not found in namespace 'default'` } } });
  await control({ send: { type: "workflow_progress", data: { cluster_id: "c7e1f0a2" } } });
  await expect(pod.getByText("This pod is gone")).toBeVisible();
  await expect(pod.locator(".sp-head-state")).toHaveText("Gone");
  await expect(pod.locator(".sp-facts")).toContainText(API); // what was last seen
  await pod.getByRole("button", { name: "Show pods" }).click();
  expect(urlOf(page)).toBe("/clusters/dev-stack/pods");
});

test.describe("a restart from outside Seedpod, which sends no event", () => {
  const NEW = "api-7c5d8b9f4-n8wq2";
  const list = (page) => page.getByRole("region", { name: "dev-stack", exact: true });

  test("the list drops the old pod as soon as its panel says it is gone", async ({ page }) => {
    const control = await openApp(page, "/clusters/dev-stack/pods");
    const old = list(page).getByRole("link", { name: /^api\b/ }).first();
    await expect(old).toBeVisible();
    await control({ replace: { [API]: NEW } });
    await old.click(); // the list still has it
    await expect(panel(page).getByText("This pod is gone")).toBeVisible();
    await expect(list(page)).toContainText(NEW.slice(4));
    await expect(list(page)).not.toContainText(API.slice(4));
    await expect(list(page).locator(".sp-selected")).toHaveCount(0);
  });

  test("the list reads again by itself", async ({ page }) => {
    await page.clock.install();
    const control = await openApp(page, "/clusters/dev-stack/pods");
    await expect(list(page)).toContainText(API.slice(4));
    await control({ replace: { [API]: NEW } });
    await page.clock.runFor(16000);
    await expect(list(page)).toContainText(NEW.slice(4));
    await expect(list(page)).not.toContainText(API.slice(4));
  });
});

test("a pod that is not there, on every tab", async ({ page }) => {
  for (const part of ["", "/environment", "/events"]) {
    await openApp(page, `${base("api-6d9f7c8b5-zzzzz")}${part}`);
    await expect(panel(page).getByText("This pod is gone")).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "Show pods" })).toBeVisible();
  }
  await openApp(page, `${base("api-6d9f7c8b5-zzzzz")}/logs`);
  await expect(panel(page).getByRole("alert")).toContainText("This pod is gone.");
});

test("when the cluster does not answer, the API's words show with Try again (E4)", async ({ page }) => {
  const detail = "kubectl.get_pod_details: could not reach the cluster";
  const control = await openApp(page, base(API), { before: { fail: { [DETAIL]: { status: 502, detail } } } });
  const banner = panel(page).locator(".sp-banner");
  await expect(banner).toContainText(detail);
  await control({ fail: { [DETAIL]: null } });
  await banner.getByRole("button", { name: "Try again" }).click();
  await expect(panel(page).locator(".sp-gauge").first()).toBeVisible();
  // A later failure keeps what was there.
  await control({ fail: { [DETAIL]: { status: 502, detail } } });
  await control({ send: { type: "workflow_progress", data: { cluster_id: "c7e1f0a2" } } });
  await expect(banner).toContainText(`${detail}. What is below is less than a minute old.`);
  await expect(panel(page).locator(".sp-facts")).toContainText(API);
});

test("without figures the gauges say no data (S5)", async ({ page }) => {
  await openApp(page, base(API), { before: { fail: { "/api/metrics": { status: 500, detail: "No figures" } } } });
  await expect(panel(page).locator(".sp-gauge")).toContainText(["no data", "no data", "no data"]);
  await expect(panel(page).getByText("No usage figures: No figures.")).toBeVisible();
});

test("Escape empties a filter, then closes the pod, then the cluster (K2)", async ({ page }) => {
  await openApp(page, "/clusters/dev-stack/pods");
  await page.goto(`${base(API)}/environment`);
  const filter = panel(page).getByRole("searchbox", { name: "Filter variables" });
  await filter.fill("DATABASE");
  await filter.press("Escape");
  await expect(filter).toHaveValue("");
  expect(urlOf(page)).toBe(`${base(API)}/environment`);
  await page.keyboard.press("Escape");
  await expect.poll(() => urlOf(page)).toBe("/clusters/dev-stack/pods");
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => urlOf(page)).toBe("/fleet");
});

test("beside the pod list the container table keeps the columns that fit (L9)", async ({ page }) => {
  await page.setViewportSize({ width: 901, height: 800 });
  await openApp(page, base(API));
  const table = panel(page).getByRole("table", { name: "Containers" });
  await expect(table.getByRole("columnheader")).toHaveText(["Container", "Status", "Restarts", "Image"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(table.getByRole("columnheader")).toHaveText(["Container", "Status", "Restarts", "CPU", "Memory", "Image"]);
});

for (const width of [1100, 901, 900]) {
  test(`at ${width} px nothing is out of reach (L1, L9)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const part of ["", "/logs", "/environment", "/events"]) {
      await openApp(page, `${base(API)}${part}`);
      await expect(panel(page).locator(".sp-gauge-value, .sp-log-line, tbody tr").first()).toBeVisible();
      await expect(panel(page).getByRole("button", { name: "Close panel" })).toBeInViewport();
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
    }
  });
}
