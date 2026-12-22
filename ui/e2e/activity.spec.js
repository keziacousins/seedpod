import { expect, test } from "@playwright/test";
import { openApp, urlOf } from "./app.js";
import { expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const change = (cluster_id, old_status, new_status) => ({ type: "cluster_state_changed", data: { cluster_id, old_status, new_status } });
const DEV = "c7e1f0a2";

const table = (page) => page.locator(".sp-table tbody tr");
const rowOf = (page, text) => table(page).filter({ hasText: text });
const notes = (page) => page.locator(".sp-table-foot");
const group = (page, name) => page.getByRole("button", { name: new RegExp(`^${name}( \\d+)?$`) });

async function open(page, path = "/activity", options) {
  const control = await openApp(page, path, options);
  // The stream has to be open before an event is sent.
  await expect(page.getByText("Reconnecting")).toHaveCount(0);
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((entry) => entry.name.includes("/api/instances")));
  await page.waitForTimeout(300);
  return control;
}

test("E3, L1, C5: says what it is, and starts empty", async ({ page }) => {
  await open(page);
  await expect(page.getByText("No events yet. They show here as they happen.")).toBeVisible();
  await expect(notes(page)).toContainText("Live events of this tab only.");
  await expect(notes(page)).toContainText("A key for one environment also gets the workflow steps");
  await expectNoPageScroll(page);
  await expectOneFilledButton(page);
});

test("L8: an event shows by name and opens its cluster, and Back returns", async ({ page }) => {
  const control = await open(page);
  await control({ send: change(DEV, "active", "destroy-scheduled") });
  const row = rowOf(page, "cluster_state_changed");
  await expect(row).toContainText("Cluster is to be destroyed");
  await expect(row).toContainText("Active to destroy scheduled");
  await expect(row.locator("td").last().locator("span")).toHaveAttribute("title", /\d\d/);
  await expect(row.getByRole("link", { name: "dev-stack" })).toHaveAttribute("href", `/clusters/${DEV}`);
  await row.locator("td").nth(2).click();
  await expect.poll(() => urlOf(page)).toBe(`/clusters/${DEV}`);
  await page.goBack();
  await expect(rowOf(page, "cluster_state_changed")).toBeVisible();
});

test("links deployments, instances and snapshots", async ({ page }) => {
  const control = await open(page);
  await control({ send: { type: "deployment_status_changed", data: { deployment_id: "90cc12de", cluster_id: DEV, old_status: "pending", new_status: "deploying" } } });
  await control({ send: { type: "instance_state_changed", data: { instance_id: "nothing-known", old_status: "", new_status: "provisioning" } } });
  await control({ send: { type: "snapshot_restore_completed", data: { cluster_id: DEV, snapshot_id: "x1", status: "failed", services_restored: [], error: "pg_restore failed" } } });
  await expect(rowOf(page, "deployment_status_changed").getByRole("link", { name: "90cc12de" })).toHaveAttribute("href", "/deployments/90cc12de");
  await expect(rowOf(page, "instance_state_changed").getByRole("link", { name: "nothing-" }).first()).toHaveAttribute("href", "/instances/nothing-known");
  await expect(rowOf(page, "Snapshot restore failed").getByRole("link", { name: "x1" })).toHaveAttribute("href", "/snapshots/x1");
});

test("C2, L8: leaves out the noisy types until asked, with groups, filter and sort in the URL", async ({ page }) => {
  const control = await open(page);
  await control({ send: { type: "workflow_progress", data: { cluster_id: DEV, workflow: "deploy-waves", step_path: "wave[0].ready", attempt: 1, message: "deploy.await_wave: poll" } } });
  await control({ send: { type: "job_failed", data: { run_id: "r1", workflow: "deploy-waves", cluster_id: DEV } } });
  await control({ send: change(DEV, "provisioning", "active") });
  await expect(table(page)).toHaveCount(2);
  await group(page, "All").click();
  await expect(table(page)).toHaveCount(3);
  await expect.poll(() => urlOf(page)).toBe("/activity?show=all");
  await expect(table(page).first()).toContainText("Cluster is active"); // newest first

  await page.getByLabel("Filter events").fill("workflow_progress");
  await expect(table(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Time" }).click();
  await expect.poll(() => urlOf(page)).toBe("/activity?show=all&q=workflow_progress&sort=time");
  await page.reload();
  await expect(page.getByLabel("Filter events")).toHaveValue("workflow_progress");
  await expect(group(page, "All")).toHaveAttribute("aria-pressed", "true");
});

test("a long name ends in an ellipsis, and the title has it whole with the ID", async ({ page }) => {
  const long = "a-preview-cluster-with-a-very-long-name-indeed";
  const control = await open(page, "/activity", { before: { change: { clusters: { "dev-stack": { slug: long } } } } });
  await control({ send: change(DEV, "provisioning", "active") });
  const link = rowOf(page, "cluster_state_changed").getByRole("link", { name: long }).last();
  await expect(link).toHaveAttribute("title", `${long}, ${DEV}`);
  expect(await link.evaluate((el) => [getComputedStyle(el).textOverflow, el.scrollWidth > el.clientWidth])).toEqual(["ellipsis", true]);
});

test("a pause stays while another page is open", async ({ page }) => {
  const control = await open(page);
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("link", { name: "Health" }).click();
  await control({ send: change(DEV, "provisioning", "active") });
  await page.getByRole("link", { name: "Activity" }).click();
  await expect(notes(page)).toContainText("Paused. 1 event waiting.");
  await expect(table(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(table(page)).toHaveCount(1);
});

test("pause keeps the rows and counts what waits, and clear empties", async ({ page }) => {
  const control = await open(page);
  await control({ send: change(DEV, "provisioning", "active") });
  await expect(table(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Pause" }).click();
  await control({ send: change(DEV, "active", "destroying") });
  await control({ send: change(DEV, "destroying", "destroyed") });
  await expect(notes(page)).toContainText("Paused. 2 events waiting.");
  await expect(table(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(table(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(table(page)).toHaveCount(0);
});

test("keeps the events while another page is open", async ({ page }) => {
  const control = await open(page);
  await page.getByRole("link", { name: "Health" }).click();
  await control({ send: change(DEV, "provisioning", "active") });
  await page.getByRole("link", { name: "Activity" }).click();
  await expect(table(page)).toHaveCount(1);
});

test("marks a gap after a lost connection", async ({ page }) => {
  const control = await open(page);
  await control({ stream: "down" });
  await expect(notes(page)).toContainText("Reconnecting. Events sent now will not show here.");
  await control({ stream: "up" });
  await expect(rowOf(page, "Connected again")).toHaveCount(1, { timeout: 15000 });
});

const flood = async (control, count, name = "flood") => {
  for (let i = 0; i < count; i += 25) {
    await Promise.all(
      Array.from({ length: Math.min(25, count - i) }, (_, j) =>
        control({ send: { type: "cluster_state_changed", data: { cluster_id: `${name}-${i + j}`, old_status: "", new_status: "provisioning" } } }),
      ),
    );
  }
};

test("E2: new rows do not move the rows of a person who has scrolled or has the focus", async ({ page }) => {
  const control = await open(page);
  await flood(control, 40);
  await expect(table(page)).toHaveCount(40);
  const scroller = page.locator(".sp-table-scroll");
  await scroller.evaluate((el) => (el.scrollTop = 300));
  const seen = () =>
    page.evaluate(() => {
      const top = document.querySelector(".sp-table-scroll th").getBoundingClientRect().bottom;
      const row = [...document.querySelectorAll(".sp-table tbody tr")].find((item) => item.getBoundingClientRect().bottom > top);
      return [row.textContent, Math.round(row.getBoundingClientRect().top)];
    });
  const before = await seen();
  await flood(control, 5, "later");
  await expect(table(page)).toHaveCount(45);
  expect(await seen()).toEqual(before);

  const link = table(page).nth(12).getByRole("link").first();
  await link.focus();
  const at = (await link.boundingBox()).y;
  const name = await link.getAttribute("href");
  await flood(control, 5, "more");
  await expect(table(page)).toHaveCount(50);
  await expect(page.locator(":focus")).toHaveAttribute("href", name);
  expect(Math.abs((await page.locator(":focus").boundingBox()).y - at)).toBeLessThan(2);
});

test("says when older events were dropped, and stays usable", async ({ page }) => {
  test.slow();
  const control = await open(page);
  await flood(control, 510);
  await expect(notes(page)).toContainText("Only the last 500 events are kept: 10 events older than these were dropped.", { timeout: 30000 });
  await expect(table(page)).toHaveCount(500);
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  await expectNoPageScroll(page);
  await expectNoNestedScroll(page);
});

test("says when the names cannot be read", async ({ page }) => {
  const control = await openApp(page, "/activity", { before: { fail: { "GET /api/clusters": { status: 403, detail: "No" } } } });
  await expect(notes(page)).not.toContainText("could not be read"); // no ID is on screen yet
  await control({ send: change(DEV, "provisioning", "active") });
  await expect(notes(page)).toContainText("The names of clusters could not be read, so IDs are shown.");
  await expect(rowOf(page, "Cluster is active").getByRole("link", { name: DEV })).toBeVisible();
});

test("L9, K1: is usable at 901 px, and by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 901, height: 700 });
  const control = await open(page);
  await control({ send: change(DEV, "provisioning", "active") });
  await expectNoPageScroll(page);
  await page.getByRole("button", { name: "Pause" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Resume" })).toBeFocused();
  await rowOf(page, "Cluster is active").getByRole("link", { name: "dev-stack" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => urlOf(page)).toBe(`/clusters/${DEV}`);
});
