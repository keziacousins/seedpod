import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";

const rows = (page) => page.locator(".sp-level tbody tr");
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const form = (page) => page.getByRole("dialog");
const dialog = (page) => page.getByRole("alertdialog");
const status = (page, text) => page.getByRole("status").getByText(text);

async function openRestore(page, name = "staging-1220") {
  await panel(page, name).getByRole("button", { name: "Restore", exact: true }).click();
}

async function fillRestore(page, cluster = /^dev-stack/) {
  const select = form(page).getByLabel("Restore into");
  const option = await select.locator("option", { hasText: cluster }).getAttribute("value");
  await select.selectOption(option);
  await form(page).getByRole("checkbox", { name: /^Replace the data/ }).check();
}

test.describe("the list", () => {
  test("shows each snapshot, and says which source cluster is gone", async ({ page }) => {
    await openApp(page, "/snapshots");
    await expect(rows(page)).toHaveCount(4);
    for (const column of ["Snapshot", "Cluster", "Branch", "Profile", "Size", "Created by", "Created"]) {
      await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
    }
    await expect(rows(page).filter({ hasText: "auto-pr-209" })).toContainText("Destroyed");
    await expect(page.getByText("One that fails leaves no entry.")).toBeVisible();
    await expect(rows(page).filter({ hasText: "dev-seed" }).getByRole("link", { name: "dev-stack" })).toHaveAttribute("href", /\/clusters\//);
    await expect(rows(page).filter({ hasText: "dev-seed" }).getByRole("link", { name: "exampleco-stack" })).toHaveAttribute(
      "href",
      "/config/profiles/exampleco-stack",
    );
  });

  test("groups, filters and sorts in the URL, and survives Back and reload", async ({ page }) => {
    await openApp(page, "/snapshots");
    await page.getByRole("button", { name: /^Automatic/ }).click();
    await expect(rows(page)).toHaveCount(2);
    await page.getByLabel("Filter snapshots").fill("release");
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole("button", { name: "Size" }).click();
    expect(urlOf(page)).toBe("/snapshots?show=auto&q=release&sort=size");
    await rows(page).getByRole("link", { name: /staging-1221/ }).click();
    await expect(panel(page, "staging-1221")).toBeVisible();
    await page.reload();
    await expect(panel(page, "staging-1221")).toBeVisible();
    await page.goBack();
    await expect(panel(page, "staging-1221")).toHaveCount(0);
    await expect(rows(page)).toHaveCount(1);
  });

  test("an empty filter repeats itself", async ({ page }) => {
    await openApp(page, "/snapshots");
    await page.getByLabel("Filter snapshots").fill("zzz");
    await expect(page.getByText('Nothing matches "zzz".')).toBeVisible();
  });

  test("an empty list says so", async ({ page }) => {
    await page.route("**/api/snapshots", (request) => request.fulfill({ json: { snapshots: [] } }));
    await openApp(page, "/snapshots");
    await expect(page.getByText("There are no snapshots. Create one from an active cluster.")).toBeVisible();
  });

  for (const code of [403, 422, 500]) {
    test(`a ${code} is shown with a way to try again`, async ({ page }) => {
      const control = await openApp(page, "/snapshots", { before: { fail: { "GET /api/snapshots": { status: code, detail: "No list" } } } });
      await expect(page.getByRole("alert")).toContainText("Could not load the snapshots: No list.");
      await expect(page.getByText("There are no snapshots")).toHaveCount(0);
      await control({ fail: { "GET /api/snapshots": null } });
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(rows(page)).toHaveCount(4);
    });
  }

  test("says when the source clusters cannot be checked", async ({ page }) => {
    await openApp(page, "/snapshots", { before: { fail: { "GET /api/clusters": { status: 403, detail: "No clusters for you" } } } });
    await expect(rows(page)).toHaveCount(4);
    await expect(page.getByText("Whether a source cluster still exists is not shown: No clusters for you")).toBeVisible();
  });

  test("a destroy that made a snapshot reads the list again", async ({ page }) => {
    const control = await openApp(page, "/snapshots");
    await expect(rows(page)).toHaveCount(4);
    const requests = watchRequests(page);
    await control({ send: { type: "cluster_state_changed", data: {} } });
    await expect.poll(() => requests("GET /api/snapshots")).toBe(1);
  });
});

test.describe("the panel", () => {
  test("shows the facts and the databases", async ({ page }) => {
    await openApp(page, "/snapshots");
    await rows(page).getByRole("link", { name: /staging-1220/ }).click();
    expect(urlOf(page)).toBe("/snapshots/s1");
    const open = panel(page, "staging-1220");
    for (const text of ["Ready", "release", "1.8 GiB", "Before release", "By hand", "exampleco-stack", "sam", "2d ago"]) {
      await expect(open).toContainText(text);
    }
    await expect(open.getByRole("table", { name: "Databases" }).locator("tbody tr")).toHaveCount(2);
    await expect(open.getByRole("table", { name: "Databases" })).toContainText("keycloak");
    await expect(page).toHaveTitle("staging-1220, Seedpod");
    await page.keyboard.press("Escape");
    expect(urlOf(page)).toBe("/snapshots");
  });

  test("says no data for a size the server does not have, and that the cluster is destroyed", async ({ page }) => {
    await openApp(page, "/snapshots/s4");
    const open = panel(page, "auto-pr-209-2026-12-18");
    await expect(open).toContainText("pr-209 (destroyed)");
    await expect(open).toContainText("Automatically, before a destroy");
    await expect(open.getByRole("row").filter({ hasText: "opensearch" })).toContainText("no data");
  });

  test("a snapshot that is not there", async ({ page }) => {
    await openApp(page, "/snapshots/nope");
    await expect(page.getByText("There is no snapshot with this ID.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
  });

  for (const code of [403, 500]) {
    test(`a ${code} shows no buttons until it can be read`, async ({ page }) => {
      const control = await openApp(page, "/snapshots/s1", {
        before: { fail: { "GET /api/snapshots/s1": { status: code, detail: "No snapshot for you" } } },
      });
      await expect(page.getByText("No snapshot for you")).toBeVisible();
      await expect(page.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
      await control({ fail: { "GET /api/snapshots/s1": null } });
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
    });
  }
});

test.describe("delete", () => {
  test("starts on Cancel, deletes, and goes back to the list", async ({ page }) => {
    await openApp(page, "/snapshots/s4");
    const button = panel(page, "auto-pr-209-2026-12-18").getByRole("button", { name: "Delete" });
    await button.click();
    await expect(dialog(page)).toContainText("stored database copies");
    await expect(dialog(page)).toContainText("may be the only copy");
    await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(button).toBeFocused();
    await button.click();
    await dialog(page).getByRole("button", { name: "Delete snapshot" }).click();
    await expect(status(page, "Deleted snapshot auto-pr-209-2026-12-18.")).toBeVisible();
    expect(urlOf(page)).toBe("/snapshots");
    await expect(rows(page)).toHaveCount(3);
  });

  for (const [name, fail] of [
    ["a 500", (page) => page.route("**/api/snapshots/s1", (r) => (r.request().method() === "DELETE" ? r.fulfill({ status: 500, json: { detail: "Broken" } }) : r.fallback()))],
    ["no answer", (page) => page.route("**/api/snapshots/s1", (r) => (r.request().method() === "DELETE" ? r.abort() : r.fallback()))],
  ]) {
    test(`${name} says that it may have been deleted, and reads the list again`, async ({ page }) => {
      await fail(page);
      await openApp(page, "/snapshots/s1");
      await expect(rows(page)).toHaveCount(4);
      const requests = watchRequests(page);
      await panel(page, "staging-1220").getByRole("button", { name: "Delete" }).click();
      await dialog(page).getByRole("button", { name: "Delete snapshot" }).click();
      await expect(dialog(page).getByRole("alert")).toContainText("The snapshot may have been deleted.");
      await expect.poll(() => requests("GET /api/snapshots")).toBe(1);
    });
  }

  test("a refusal stays in the dialog", async ({ page }) => {
    await openApp(page, "/snapshots/s1", {
      before: { fail: { "DELETE /api/snapshots/s1": { status: 403, detail: "Missing permission snapshots:delete" } } },
    });
    await panel(page, "staging-1220").getByRole("button", { name: "Delete" }).click();
    await dialog(page).getByRole("button", { name: "Delete snapshot" }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText("Missing permission snapshots:delete");
    await expect(rows(page)).toHaveCount(4);
  });
});

test.describe("create", () => {
  const open = (page) => page.getByRole("button", { name: "Create snapshot" }).first().click();
  const choose = async (page, name) => {
    const select = form(page).getByLabel("Cluster");
    await select.selectOption(await select.locator("option", { hasText: name }).getAttribute("value"));
  };

  test("offers active clusters, checks the fields, and opens what it made", async ({ page }) => {
    await openApp(page, "/snapshots", { before: { delay: { "POST /api/snapshots": 800 } } });
    await open(page);
    await expect(form(page).getByLabel("Cluster")).toBeFocused();
    await expect(form(page).locator("option", { hasText: "web-preview" })).toBeDisabled();
    await expect(form(page).locator("option", { hasText: "pr-209" })).toHaveCount(0);
    await form(page).getByRole("button", { name: "Create snapshot" }).click();
    await expect(form(page).getByText("Choose a cluster.")).toBeVisible();
    await expect(form(page).getByText("Enter a name.")).toBeVisible();
    await choose(page, "dev-stack");
    await form(page).getByLabel("Name").fill("before-migration");
    await page.keyboard.press("Escape"); // a form with changes stays
    await expect(form(page)).toBeVisible();
    await form(page).getByRole("button", { name: "Create snapshot" }).click();
    await expect(form(page).getByRole("button", { name: "Creating" })).toBeDisabled();
    await expect(form(page)).toContainText("Keep this page open");
    await expect(status(page, "Created snapshot before-migration of dev-stack.")).toBeVisible();
    await expect(panel(page, "before-migration")).toBeVisible();
    await expect(rows(page)).toHaveCount(5);
  });

  test("keeps what was typed when the server refuses", async ({ page }) => {
    await openApp(page, "/snapshots", {
      before: { fail: { "POST /api/snapshots": { status: 400, detail: "no running pod found for service 'postgres'" } } },
    });
    await open(page);
    await choose(page, "dev-stack");
    await form(page).getByLabel("Name").fill("x");
    await form(page).getByRole("button", { name: "Create snapshot" }).click();
    await expect(form(page).getByRole("alert")).toHaveText("no running pod found for service 'postgres'");
    await expect(form(page).getByLabel("Name")).toHaveValue("x");
  });

  test("says what to do after a 500 with no reason", async ({ page }) => {
    await openApp(page, "/snapshots", { before: { fail: { "POST /api/snapshots": { status: 500, detail: "Unknown error" } } } });
    await open(page);
    await choose(page, "staging");
    await form(page).getByLabel("Name").fill("x");
    await form(page).getByRole("button", { name: "Create snapshot" }).click();
    await expect(form(page).getByRole("alert")).toContainText("Unknown error. The server gave no reason. Look for x in the list");
  });

  test("an unreachable cluster is a reason, so it does not send the person to the list", async ({ page }) => {
    await openApp(page, "/snapshots", { before: { fail: { "POST /api/snapshots": { status: 503, detail: "cluster c1 unreachable" } } } });
    await open(page);
    await choose(page, "staging");
    await form(page).getByLabel("Name").fill("x");
    await form(page).getByRole("button", { name: "Create snapshot" }).click();
    await expect(form(page).getByRole("alert")).toHaveText("cluster c1 unreachable");
  });

  test("tells the failure even after another snapshot was opened", async ({ page }) => {
    await openApp(page, "/snapshots", {
      before: { delay: { "POST /api/snapshots": 1200 }, fail: { "POST /api/snapshots": { status: 400, detail: "No pod" } } },
    });
    await open(page);
    await choose(page, "dev-stack");
    await form(page).getByLabel("Name").fill("x");
    await form(page).getByRole("button", { name: "Create snapshot" }).click();
    await page.getByRole("link", { name: "Fleet" }).click();
    await expect(status(page, "Snapshot x was not created: No pod")).toBeVisible();
    expect(urlOf(page)).not.toContain("snapshots");
  });

  test("says when the clusters cannot be read, or none is active", async ({ page }) => {
    const control = await openApp(page, "/snapshots", { before: { fail: { "GET /api/clusters": { status: 500, detail: "Broken" } } } });
    await open(page);
    await expect(form(page)).toContainText("The clusters could not be loaded.");
    await expect(form(page).getByRole("alert")).toHaveText("Broken");
    await control({ fail: { "GET /api/clusters": null }, change: { clusters: { "dev-stack": { status: "failed" }, staging: { status: "failed" } } } });
    await form(page).getByRole("button", { name: "Try again" }).click();
    await expect(form(page)).toContainText("No cluster is active.");
    await expect(form(page).getByRole("button", { name: "Create snapshot" })).toBeDisabled();
  });
});

test.describe("restore", () => {
  test("an error with nothing started does not claim a half restore", async ({ page }) => {
    await page.route("**/api/snapshots/s1/restore", (request) =>
      request.fulfill({ json: { success: false, services_restored: [], services_failed: [], error: "target cluster has no kubeconfig yet" } }),
    );
    await openApp(page, "/snapshots/s1");
    await openRestore(page);
    await fillRestore(page);
    await form(page).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(form(page).getByRole("alert")).toHaveText(
      "target cluster has no kubeconfig yet. Not restored: postgres, keycloak. If a database had started, it may be half restored.",
    );
  });

  test("names the target, asks for the tick, and reports success", async ({ page }) => {
    await openApp(page, "/snapshots/s1", { before: { delay: { "POST /api/snapshots/s1/restore": 800 } } });
    await openRestore(page);
    await expect(form(page).getByLabel("Restore into")).toBeFocused();
    await expect(form(page)).toContainText("Other tables stay.");
    await form(page).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(form(page).getByText("Choose an active cluster.")).toBeVisible();
    await expect(form(page).getByText("Tick this to restore.")).toBeVisible();
    await fillRestore(page);
    await expect(form(page)).toContainText("This copies data from the staging environment into ephemeral.");
    await expect(form(page).getByRole("checkbox", { name: "Replace the data in dev-stack" })).toBeChecked();
    const sent = page.waitForRequest((request) => request.method() === "POST");
    await form(page).getByRole("button", { name: "Restore", exact: true }).click();
    expect((await sent).postDataJSON()).toMatchObject({ services: null });
    await expect(form(page).getByRole("button", { name: "Restoring" })).toBeDisabled();
    await expect(status(page, "Restored staging-1220 into dev-stack.")).toBeVisible();
    await expect(form(page)).toHaveCount(0);
  });

  test("sends only the chosen databases, and refuses none", async ({ page }) => {
    await openApp(page, "/snapshots/s1");
    await openRestore(page);
    await fillRestore(page);
    await form(page).getByRole("checkbox", { name: "postgres" }).uncheck();
    await form(page).getByRole("checkbox", { name: "keycloak" }).uncheck();
    await form(page).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(form(page).getByText("Choose at least one database.")).toBeVisible();
    await form(page).getByRole("checkbox", { name: "keycloak" }).check();
    const sent = page.waitForRequest((request) => request.method() === "POST");
    await form(page).getByRole("button", { name: "Restore", exact: true }).click();
    expect((await sent).postDataJSON()).toMatchObject({ services: ["keycloak"] });
  });

  test("a failed restore with status 200 is shown as a failure", async ({ page }) => {
    await openApp(page, "/snapshots/s1", { before: { change: { clusters: { "dev-stack": { demo_missing_pods: ["keycloak"] } } } } });
    await openRestore(page);
    await fillRestore(page);
    await form(page).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(form(page).getByRole("alert")).toHaveText(
      "The restore failed. No running pod or no stored file was found for keycloak. Restored: postgres. Not restored: keycloak.",
    );
    await expect(form(page).getByRole("checkbox", { name: /^Replace/ })).toBeChecked();
  });

  test("the server's refusal of a profile without the databases", async ({ page }) => {
    await openApp(page, "/snapshots/s1", {
      before: { change: { clusters: { "dev-stack": { provider_config: { deployment_profile: "exampleco-web-2" } } } } },
    });
    await openRestore(page);
    await fillRestore(page);
    await form(page).getByRole("button", { name: "Restore", exact: true }).click();
    await expect(form(page).getByRole("alert")).toHaveText(/^Target profile 'exampleco-web-2' missing persistence config for: keycloak, postgres\./);
  });

  for (const [code, known] of [[403, true], [404, true], [422, true], [500, false], [503, false]]) {
    test(`a ${code} stays in the form`, async ({ page }) => {
      await openApp(page, "/snapshots/s1", { before: { fail: { "POST /api/snapshots/s1/restore": { status: code, detail: "No good" } } } });
      await openRestore(page);
      await fillRestore(page);
      await form(page).getByRole("button", { name: "Restore", exact: true }).click();
      await expect(form(page).getByRole("alert")).toContainText("No good");
      await expect(form(page).getByRole("alert").filter({ hasText: "cannot tell" })).toHaveCount(known ? 0 : 1);
    });
  }

  test("a database that needs a restore command says so, and is not chosen", async ({ page }) => {
    await openApp(page, "/snapshots/s4");
    await openRestore(page, "auto-pr-209-2026-12-18");
    await expect(form(page).getByRole("checkbox", { name: "search" })).not.toBeChecked();
    await expect(form(page).getByRole("checkbox", { name: "search" })).toBeEnabled();
    await expect(form(page)).toContainText("Needs a restore command in the profile");
  });
});

test("at 901 px the panel, its buttons and the forms are within reach", async ({ page }) => {
  await page.setViewportSize({ width: 901, height: 700 });
  await openApp(page, "/snapshots/s1");
  await expect(panel(page, "staging-1220").getByRole("button", { name: "Delete" })).toBeInViewport();
  await openRestore(page);
  await expect(form(page).getByRole("button", { name: "Restore", exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
