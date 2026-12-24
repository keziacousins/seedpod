import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIabc me@exampleco";
const panel = (page, name = "build-2") => page.getByRole("region", { name, exact: true });
const form = (page) => page.getByRole("dialog", { name: "Create instance" });
const dialog = (page) => page.getByRole("alertdialog");
const fact = (page, label) => page.locator(".sp-facts > div").filter({ has: page.locator(`dt:text-is("${label}")`) }).locator("dd");
const gauge = (page, label) => page.locator(".sp-gauge").filter({ has: page.locator(`.sp-gauge-label:text-is("${label}")`) });
const openForm = async (page, options) => {
  const control = await openApp(page, "/fleet", options);
  await page.getByRole("button", { name: "Create instance" }).click();
  await expect(form(page)).toBeVisible();
  return control;
};
const field = (page, name) => form(page).getByLabel(name);
const send = (page) => form(page).getByRole("button", { name: /Creat/ });
const fill = async (page, name = "build-9") => {
  await field(page, "Name").fill(name);
  await field(page, "SSH public key").fill(KEY);
};

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test.describe("the instance panel", () => {
  for (const id of ["build-2", "8e93f1a6"]) {
    test(`opens by ${id} with every fact`, async ({ page }) => {
      await openApp(page, `/instances/${id}`);
      await expect(panel(page)).toContainText("Active");
      await expect(page).toHaveTitle("build-2, Seedpod");
      await expect(fact(page, "Lease")).toHaveText(/^\dh \d\dm left$/);
      await expect(fact(page, "Hard limit")).toHaveText(/^2\dh \d\dm left$/);
      await expect(fact(page, "Address")).toContainText("100.64.0.12");
      await expect(fact(page, "Address").getByRole("button", { name: /Copy/ })).toBeVisible();
      await expect(fact(page, "Provider")).toHaveText("tart");
      await expect(fact(page, "Template")).toHaveText("build-worker");
      await expect(fact(page, "Requested size")).toHaveText("medium, 4 vCPU, 8 GB, 80 GB disk");
      await expect(fact(page, "Selected size")).toHaveText("–");
      await expect(fact(page, "Price")).toHaveText("$0.071/h, not billed");
      await expect(fact(page, "Cost so far")).toHaveText("Not billed");
      await expect(fact(page, "Owner")).toHaveText("Key 10");
      await expect(fact(page, "Environment")).toHaveText("ephemeral");
      await expect(fact(page, "Lease length")).toHaveText("8h");
      for (const label of ["Lease ends", "Hard limit ends", "Created", "Updated"]) await expect(fact(page, label)).toHaveText(/\d{4}.*\d\d:\d\d/);
      await expect(fact(page, "ID")).toContainText("8e93f1a6");
      await expect(gauge(page, "CPU")).toContainText("64%");
      await expect(gauge(page, "Memory").first()).toContainText("5.4 GiB of 8.0 GiB");
      await expect(gauge(page, "Load")).toContainText("2.56");
      await expect(gauge(page, "Disk")).toContainText("44%");
      await expect(page.locator(".sp-gauge")).toHaveCount(6);
    });
  }

  test("says no data, and no swap", async ({ page }) => {
    await openApp(page, "/instances/scratch");
    await expect(page.locator(".sp-gauge-value")).toHaveText(Array(6).fill("no data"));
    await expect(page.getByText("The last try to read them")).toHaveCount(0);

    await page.route("**/api/metrics?instance=*", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      Object.assign(body.instances[0].current, { swap_total_bytes: 0, swap_percent: null, load1: null });
      await route.fulfill({ response, json: body });
    });
    await page.goto("/instances/build-2");
    await expect(gauge(page, "Swap")).toContainText("no swap");
    await expect(gauge(page, "Load")).toContainText("no data");
  });

  test("shows the failure first, with a way to the history (S6)", async ({ page }) => {
    await openApp(page, "/instances/scratch");
    const banner = page.locator(".sp-banner");
    await expect(banner).toContainText("Instance failed");
    await expect(banner).toContainText("SSH did not answer");
    await expect(page.locator(".sp-scroll > *").first()).toHaveClass(/sp-banner/);
    await expect(panel(page, "scratch").getByRole("button", { name: "Renew lease" })).toHaveCount(0);
    await banner.getByRole("button", { name: "State history" }).click();
    expect(urlOf(page)).toBe("/instances/scratch/history");
  });

  test("has its history at its own URL, newest first, and follows events", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/instances/build-2");
    await expect(fact(page, "Provider")).toBeVisible();
    expect(requests("GET /api/instances/build-2/audit")).toBe(0);
    await panel(page).getByRole("link", { name: "State history" }).click();
    expect(urlOf(page)).toBe("/instances/build-2/history");
    const rows = panel(page).locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("Active");
    await expect(rows.first()).toContainText("Provisioning finished");
    await expect(rows.first()).toContainText("InstanceProvisioned");
    await expect(rows.first()).toContainText("engine");
    await expect(rows.last()).toContainText("api:build-bot");
    await control({ send: { type: "instance_state_changed", data: { instance_id: "other" } } });
    await control({ send: { type: "instance_state_changed", data: { instance_id: "8e93f1a6" } } });
    await expect.poll(() => requests("GET /api/instances/build-2/audit")).toBe(2);
    await page.goBack();
    expect(urlOf(page)).toBe("/instances/build-2");
  });

  test("follows live changes, and reads again after a lost connection", async ({ page }) => {
    const control = await openApp(page, "/instances/build-2");
    await expect(fact(page, "Address")).toContainText("100.64.0.12");
    await control({ change: { instances: { "build-2": { address: "100.64.0.99" } } } });
    await control({ send: { type: "instance_state_changed", data: { instance_id: "8e93f1a6" } } });
    await expect(fact(page, "Address")).toContainText("100.64.0.99");
    await control({ change: { instances: { "build-2": { address: "100.64.0.98" } } }, stream: "drop" });
    await expect(fact(page, "Address")).toContainText("100.64.0.98");
  });

  test("renews, and says when the lease now ends", async ({ page }) => {
    await openApp(page, "/instances/build-2");
    const before = await fact(page, "Lease ends").textContent();
    await panel(page).getByRole("button", { name: "Renew lease" }).click();
    await expect(dialog(page)).toContainText("Renew the lease of build-2?");
    await expect(dialog(page)).toContainText("8h from now");
    await expect(dialog(page)).toContainText("The hard limit is");
    await expectOneFilledButton(page);
    await dialog(page).getByRole("button", { name: "Renew lease" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByText("Renewed the lease of build-2. It ends at")).toBeVisible();
    await expect(fact(page, "Lease ends")).not.toHaveText(before);
    await expect(fact(page, "Lease")).toHaveText(/^(7h 59m|8h 00m) left$/);
  });

  test("warns when the hard limit cuts a renewal short", async ({ page }) => {
    const hard = new Date(Date.now() + 7 * 3600000).toISOString();
    await openApp(page, "/instances/build-2", { before: { change: { instances: { "build-2": { hard_expires_at: hard } } } } });
    await panel(page).getByRole("button", { name: "Renew lease" }).click();
    await expect(dialog(page)).toContainText(/The hard limit cuts this short: .* in (6h 59m|7h), not 8h from now/);
  });

  test("shows the server's refusal of a renewal in the dialog, and Escape closes one layer at a time", async ({ page }) => {
    await openApp(page, "/instances/build-2", {
      before: { fail: { "POST /api/instances/*": { status: 409, detail: "instance 8e93f1a6: renewal would not extend the lease" } } },
    });
    const button = panel(page).getByRole("button", { name: "Renew lease" });
    await button.click();
    await dialog(page).getByRole("button", { name: "Renew lease" }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText("instance 8e93f1a6: renewal would not extend the lease");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(button).toBeFocused();
    await page.keyboard.press("Escape");
    await expect.poll(() => urlOf(page)).toBe("/fleet");
  });

  test("destroys once, keeps the panel, and says so", async ({ page }) => {
    const requests = watchRequests(page);
    await openApp(page, "/instances/build-2", { before: { stepMs: 1500 } });
    await panel(page).getByRole("button", { name: "Destroy" }).click();
    await expect(dialog(page)).toContainText("Destroy build-2?");
    await expect(dialog(page)).toContainText("cannot undo");
    await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeFocused();
    await expectOneFilledButton(page);
    await dialog(page).getByRole("button", { name: "Destroy instance" }).dblclick();
    await expect(page.getByText("Destroying build-2.")).toBeVisible();
    await expect(panel(page)).toContainText("Destroying");
    await expect(panel(page).getByRole("button", { name: "Destroy" })).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: "Renew lease" })).toHaveCount(0);
    await expect(panel(page).locator(".sp-head-state")).toHaveText("Destroyed", { timeout: 8000 });
    await expect(fact(page, "Destroyed")).toBeVisible();
    await expect(page.getByText("Usage, last hour")).toHaveCount(0);
    expect(requests("DELETE /api/instances/8e93f1a6")).toBe(1);
    expect(urlOf(page)).toBe("/instances/build-2");
  });

  test("keeps the destroy dialog with the API's error", async ({ page }) => {
    await openApp(page, "/instances/build-2", { before: { fail: { "DELETE /api/instances/*": { status: 502, detail: "No answer" } } } });
    await panel(page).getByRole("button", { name: "Destroy" }).click();
    await dialog(page).getByRole("button", { name: "Destroy instance" }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText("No answer");
    await expect(dialog(page).getByRole("button", { name: "Destroy instance" })).toBeEnabled();
  });

  test("says when there is no such instance, and the list stays", async ({ page }) => {
    await openApp(page, "/instances/nothing");
    await expect(page.locator(".sp-banner")).toContainText("There is no instance called nothing");
    await expect(page.locator(".sp-level tbody b").first()).toBeVisible();
    await page.goto("/instances/nothing/history");
    await expect(page.locator(".sp-banner")).toContainText("There is no instance called nothing");
  });

  test("shows a refusal in the API's words, and can try again", async ({ page }) => {
    const control = await openApp(page, "/instances/build-2", {
      before: { fail: { "GET /api/instances/build-2": { status: 403, detail: "environment 'staging' is not admitted" } } },
    });
    await expect(page.locator(".sp-banner")).toContainText("environment 'staging' is not admitted");
    await control({ fail: { "GET /api/instances/build-2": null } });
    await page.locator(".sp-banner").getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".sp-banner")).toHaveCount(0);
    await expect(fact(page, "Provider")).toHaveText("tart");
  });

  test("shows the header and tabs at once, and Loading only when it is slow (E1)", async ({ page }) => {
    await openApp(page, "/instances/build-2", { before: { delay: { "/api/instances": 1500, "GET /api/instances/build-2": 1500 } } });
    await expect(panel(page).getByRole("link", { name: "State history" })).toBeVisible();
    await expect(panel(page).getByText("Loading")).toBeVisible();
    await expect(fact(page, "Provider")).toHaveText("tart");
  });
});

test.describe("the create form", () => {
  test("offers what the templates say, with reasons for what cannot be chosen", async ({ page }) => {
    await openForm(page);
    await expect(field(page, "Template")).toHaveValue("build-worker");
    await expect(field(page, "Template").locator("option")).toHaveText([
      "build-worker (tart)",
      "exampleco-dev (tart)",
      "small-cloud (digitalocean, ams3)",
    ]);
    await expect(form(page).getByRole("radio", { name: "small" })).toBeChecked();
    await expect(form(page)).toContainText("$0.071/h");
    await expect(form(page).getByRole("radio", { name: "xlarge" })).toBeDisabled();
    await expect(form(page)).toContainText("No price set");
    await expect(field(page, "Environment")).toHaveValue("ephemeral");
    await expect(field(page, "Lease, in hours")).toHaveValue("8");
    await expect(form(page)).toContainText("This template allows 24 hours in all.");
    await field(page, "Template").selectOption("exampleco-dev");
    await expect(field(page, "Environment")).toHaveValue("exampleco-dev");
    await expect(field(page, "Environment").locator('option[value="staging"]')).toBeDisabled();
    await expect(field(page, "Environment").locator('option[value="staging"]')).toContainText("the template is for exampleco-dev");
    await expect(form(page).getByRole("radio", { name: "medium" })).toBeChecked();
    await field(page, "Template").selectOption("build-worker");
    await expect(field(page, "Environment")).toHaveValue("ephemeral");
  });

  test("checks what it can, and focuses the first mistake", async ({ page }) => {
    const requests = watchRequests(page);
    await openForm(page);
    await field(page, "Lease, in hours").fill("25");
    await send(page).click();
    await expect(form(page)).toContainText("Enter a name.");
    await expect(form(page)).toContainText("Enter 24 hours or fewer.");
    await expect(form(page)).toContainText("Paste a public key.");
    await expect(field(page, "Name")).toBeFocused();
    expect(requests("POST /api/instances")).toBe(0);
  });

  test("Escape closes it only while nothing has changed (K2)", async ({ page }) => {
    await openForm(page);
    await field(page, "Template").selectOption("small-cloud");
    await field(page, "Template").selectOption("build-worker");
    await page.keyboard.press("Escape");
    await expect(form(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Create instance" }).click();
    await field(page, "Name").fill("x");
    await page.keyboard.press("Escape");
    await expect(form(page)).toBeVisible();
    await form(page).getByRole("button", { name: "Cancel" }).click();
    await expect(form(page)).toHaveCount(0);
  });

  test("creates, opens the new instance and follows it", async ({ page }) => {
    await openForm(page, { before: { stepMs: 800, delay: { "POST /api/instances": 500 } } });
    await fill(page);
    await field(page, "Lease, in hours").fill("1.5");
    const sent = page.waitForRequest((r) => r.method() === "POST");
    await send(page).click();
    await expect(form(page).getByRole("button", { name: "Creating" })).toBeDisabled();
    expect((await sent).postDataJSON()).toEqual({
      ...{ slug: "build-9", template: "build-worker", size: "small", environment: "ephemeral" },
      ...{ lease_seconds: 5400, ssh_public_key: KEY },
    });
    await expect(form(page)).toHaveCount(0);
    expect(urlOf(page)).toBe("/instances/build-9");
    await expect(page.getByText("Creating build-9.")).toBeVisible();
    await expect(panel(page, "build-9")).toBeVisible();
    await expect(panel(page, "build-9").locator(".sp-head-state")).toHaveText("Active", { timeout: 8000 });
    await expect(page.locator(".sp-level tbody")).toContainText("build-9");
    expect(await panel(page, "build-9").evaluate((el) => el.contains(document.activeElement))).toBe(true);
  });

  test("shows a taken name at the field, and the API's words above the buttons (F4)", async ({ page }) => {
    await openForm(page);
    await fill(page, "build-1");
    await send(page).click();
    await expect(form(page).getByRole("alert")).toHaveText("slug 'build-1' is taken (a slug is never reused)");
    await expect(form(page)).toContainText("The name build-1 is taken.");
    await expect(field(page, "Name")).toHaveAttribute("aria-invalid", "true");
    await expect(field(page, "SSH public key")).toHaveValue(KEY);
    await field(page, "Name").fill("build-10");
    await expect(field(page, "Name")).not.toHaveAttribute("aria-invalid", "true");
  });

  test("shows any other refusal unchanged, and keeps what was typed", async ({ page }) => {
    await openForm(page, {
      before: { fail: { "POST /api/instances": { status: 429, detail: "instance limit exceeded: 4 instances per key" } } },
    });
    await fill(page);
    await send(page).click();
    await expect(form(page).getByRole("alert")).toHaveText("instance limit exceeded: 4 instances per key");
    await expect(field(page, "Name")).toHaveValue("build-9");
    await expect(send(page)).toBeEnabled();
    expect(urlOf(page)).toBe("/fleet");
  });

  test("says when there are no templates", async ({ page }) => {
    await page.route("**/api/instance-templates", (route) => route.fulfill({ json: { templates: [] } }));
    await openForm(page);
    await expect(form(page)).toContainText("There are no templates, so an instance cannot be created.");
    await expect(send(page)).toBeDisabled();
    await form(page).getByRole("button", { name: "Cancel" }).click();
    await expect(form(page)).toHaveCount(0);
  });

  test("says when the key may not", async ({ page }) => {
    await openForm(page, { before: { fail: { "/api/instance-templates": { status: 403, detail: "Insufficient permissions for operation: instances:read" } } } });
    await expect(form(page)).toContainText("This key is not allowed to create instances.");
    await expect(form(page).getByRole("alert")).toHaveText("Insufficient permissions for operation: instances:read");
    await expect(form(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  });

  test("can try again after the templates did not load", async ({ page }) => {
    const control = await openForm(page, { before: { fail: { "/api/instance-templates": { status: 502, detail: "No answer" } } } });
    await expect(form(page).getByRole("alert")).toHaveText("No answer");
    await control({ fail: { "/api/instance-templates": null } });
    await form(page).getByRole("button", { name: "Try again" }).click();
    await expect(field(page, "Template")).toHaveValue("build-worker");
  });
});

test.describe("the shared rules", () => {
  for (const theme of ["dark", "light"]) {
    test(`hold for the panel, the dialogs and the form in ${theme}`, async ({ page }) => {
      await openApp(page, "/instances/scratch", { theme });
      await expect(gauge(page, "Disk")).toBeVisible();
      await expectAxeClean(page);
      await expectOneFilledButton(page);
      await page.goto("/instances/build-2/history");
      await expect(panel(page).locator("tbody tr")).toHaveCount(2);
      await expectAxeClean(page);
      await page.goto("/instances/build-2");
      await expect(gauge(page, "Disk")).toContainText("44%");
      await expectAxeClean(page);
      await expectNoNestedScroll(page);
      await panel(page).getByRole("button", { name: "Renew lease" }).click();
      await expectAxeClean(page);
      await page.keyboard.press("Escape");
      await panel(page).getByRole("button", { name: "Destroy" }).click();
      await expectAxeClean(page);
      await page.goto("/fleet");
      await page.getByRole("button", { name: "Create instance" }).click();
      await expect(field(page, "Name")).toBeFocused();
      await expectAxeClean(page);
      await expectOneFilledButton(page);
      await expectNoNestedScroll(page);
    });
  }

  for (const width of [1100, 901]) {
    test(`hold at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openApp(page, "/instances/build-2");
      await expect(gauge(page, "Disk")).toContainText("44%");
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      const sideways = await page.locator(".sp-panel .sp-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(sideways).toBeLessThanOrEqual(0);
      await panel(page).getByRole("link", { name: "State history" }).click();
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      await page.goto("/fleet");
      await page.getByRole("button", { name: "Create instance" }).click();
      await expect(send(page)).toBeInViewport();
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
    });
  }
});
