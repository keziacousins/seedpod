import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const LONG = "a8d41f07-5c2e-4b8a-9f31-0c6e2d7a9b15"; // being deployed on staging
const row = (page, id) => page.locator(".sp-level tbody tr").filter({ has: page.locator(`.sp-table-name[title^="${id},"]`) });
const link = (page, id) => row(page, id).locator("a.sp-table-name");
const names = (page) => page.locator(".sp-level tbody b").allTextContents();
const group = (page, name) => page.getByRole("group", { name: "Show" }).getByRole("button", { name });
const filter = (page) => page.getByRole("searchbox", { name: "Filter deployments" });
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const dialog = (page) => page.getByRole("alertdialog");
const fact = (page, label) => page.locator(".sp-facts > div").filter({ has: page.locator(`dt:text-is("${label}")`) }).locator("dd");
const action = (page, name) => page.getByRole("button", { name, exact: true });
const notice = (page) => page.locator(".sp-note");
const open = async (page, path, options) => {
  const control = await openApp(page, path, options);
  await expect(page.locator(".sp-level tbody tr").first()).toBeVisible();
  return control;
};

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test.describe("the list", () => {
  test("shows each deployment with its cluster by name", async ({ page }) => {
    await open(page, "/deployments");
    for (const column of ["Deployment", "Status", "Cluster", "Environment", "Deployed by", "Requested"]) {
      await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
    }
    await expect(row(page, "4c1e9a77")).toContainText("exampleco-stack");
    await expect(row(page, "4c1e9a77")).toContainText("api:ci-deploy");
    await expect(row(page, "4c1e9a77").getByRole("link", { name: "dev-stack" })).toHaveAttribute("href", "/clusters/c7e1f0a2");
    await expect(row(page, "a8d41f07")).toContainText("Deploying");
    expect(await names(page)).not.toContain("7db0e2f1");
  });

  test("groups with counts, and asks for the history only for All", async ({ page }) => {
    const requests = watchRequests(page);
    await open(page, "/deployments");
    await expect(group(page, /Current/)).toHaveText(/Current\s*8/);
    await expect(group(page, /Failed/)).toHaveText(/Failed\s*3/);
    await expect(group(page, "All")).toHaveText("All");
    expect(requests("GET /api/deployments?show_history=true")).toBe(0);
    expect(requests("GET /api/clusters?show_destroyed=true")).toBe(0);

    await group(page, /Failed/).click();
    expect(await names(page)).toEqual(["2f60d1b8", "c3b7e920", "e91a5c3d"]);
    expect(urlOf(page)).toBe("/deployments?show=failed");

    await group(page, "All").click();
    await expect(group(page, /All/)).toHaveText(/All\s*10/);
    await expect(row(page, "7db0e2f1")).toContainText("Superseded");
    // Its cluster is destroyed, so the name comes from the second answer.
    await expect(row(page, "d4e8a612").getByRole("link", { name: "pr-209" })).toBeVisible();
    expect(requests("GET /api/clusters?show_destroyed=true")).toBe(1);
  });

  test("L8: group, filter and sort are in the URL, and survive a panel", async ({ page }) => {
    await open(page, "/deployments?show=all&q=stack&sort=cluster&dir=desc");
    await expect(row(page, "7db0e2f1")).toBeVisible();
    const before = await names(page);
    await expect(filter(page)).toHaveValue("stack");
    await link(page, "4c1e9a77").click();
    await expect(panel(page, "4c1e9a77")).toBeVisible();
    expect(urlOf(page)).toBe("/deployments/4c1e9a77?show=all&q=stack&sort=cluster&dir=desc");
    expect(await names(page)).toEqual(before);
    await page.getByRole("button", { name: "Close panel" }).click();
    expect(urlOf(page)).toBe("/deployments?show=all&q=stack&sort=cluster&dir=desc");
    await filter(page).fill("nothing");
    await expect(page.getByText('Nothing matches "nothing".')).toBeVisible();
  });

  test("a key that may not read clusters sees their IDs", async ({ page }) => {
    await open(page, "/deployments", { before: { fail: { "/api/clusters*": { status: 403, detail: "No permission: clusters:read" } } } });
    await expect(row(page, "4c1e9a77")).toContainText("c7e1f0a2");
    await expect(row(page, "4c1e9a77").getByRole("link", { name: "c7e1f0a2" })).toHaveCount(0);
    await expect(page.getByText("Cluster names are not shown: No permission: clusters:read")).toBeVisible();
    await link(page, "4c1e9a77").click();
    await expect(fact(page, "Cluster")).toHaveText("c7e1f0a2");
    // The state of the cluster is not known, so Redeploy is offered and says so.
    await action(page, "Redeploy").click();
    await expect(dialog(page)).toContainText("The state of the cluster cannot be read.");
  });

  test("E4: a 500 shows the error and Try again", async ({ page }) => {
    const control = await openApp(page, "/deployments", { before: { fail: { "/api/deployments": { status: 500, detail: "Broken" } } } });
    await expect(page.getByRole("alert")).toContainText("Could not load the deployments: Broken.");
    await expect(page.getByText("There are no current deployments.")).toHaveCount(0);
    await control({ fail: { "/api/deployments": null } });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(row(page, "4c1e9a77")).toBeVisible();
  });
});

test.describe("L8: the URLs", () => {
  test("open each tab by its address", async ({ page }) => {
    await open(page, "/deployments/4c1e9a77");
    await expect(page).toHaveTitle("4c1e9a77, Seedpod");
    await expect(panel(page, "4c1e9a77")).toContainText("Active");
    await page.goto("/deployments/4c1e9a77/history");
    await expect(page).toHaveTitle("History, 4c1e9a77, Seedpod");
    await expect(page.getByRole("columnheader", { name: "Strategy" })).toBeVisible();
    await expect(panel(page, "4c1e9a77").locator("tbody tr")).toHaveCount(1);
    await expect(panel(page, "4c1e9a77").locator("tbody")).toContainText("exampleco/stack");
    await expect(panel(page, "4c1e9a77").getByRole("link", { name: "exampleco-stack" })).toHaveAttribute("href", "/config/profiles/exampleco-stack");
  });

  test("Back closes the last thing opened, and wrong tabs redirect", async ({ page }) => {
    await open(page, "/deployments");
    await link(page, "4c1e9a77").click();
    await panel(page, "4c1e9a77").getByRole("link", { name: /History/ }).click();
    expect(urlOf(page)).toBe("/deployments/4c1e9a77/history");
    await page.goBack();
    await expect.poll(() => urlOf(page)).toBe("/deployments/4c1e9a77");
    await page.goBack();
    await expect.poll(() => urlOf(page)).toBe("/deployments");
    await page.goto("/deployments/4c1e9a77/nothing");
    await expect.poll(() => urlOf(page)).toBe("/deployments/4c1e9a77");
  });

  test("an unknown ID says so, and the list stays", async ({ page }) => {
    await open(page, "/deployments/none");
    await expect(panel(page, "none")).toContainText("There is no deployment with this ID.");
    await expect(row(page, "4c1e9a77")).toBeVisible();
    await expect(action(page, "Retrigger")).toHaveCount(0);
  });
});

test.describe("the overview", () => {
  test("has every fact, and the images in full", async ({ page }) => {
    await open(page, "/deployments/4c1e9a77");
    await expect(fact(page, "Cluster").getByRole("link", { name: "dev-stack" })).toHaveAttribute("href", "/clusters/c7e1f0a2");
    await expect(fact(page, "Environment")).toHaveText("ephemeral");
    await expect(fact(page, "Workflow run")).toHaveText("Succeeded, run 1181c0de");
    await expect(fact(page, "Workflow run").getByRole("link")).toHaveAttribute("href", "/workflows/1181c0de-5eed-4a1f-9b2d-3f6a00001181");
    await expect(fact(page, "Repository")).toHaveText("exampleco/stack");
    await expect(fact(page, "Branch")).toHaveText("main");
    await expect(fact(page, "Commit")).toContainText("8d7e18e");
    await expect(fact(page, "Profile").getByRole("link")).toHaveAttribute("href", "/config/profiles/exampleco-stack");
    await expect(fact(page, "Strategy").getByRole("link")).toHaveAttribute("href", "/config/strategies/branch_discovery_with_fallback");
    await expect(fact(page, "Deployed by")).toHaveText("api:ci-deploy");
    await expect(fact(page, "Requested")).not.toHaveText("–");
    await expect(fact(page, "Became active")).not.toHaveText("–");
    await expect(fact(page, "Spec ref")).toHaveText("spec-4c1e9a77");
    await expect(fact(page, "ID")).toContainText("4c1e9a77");
    await expect(panel(page, "4c1e9a77").getByText("quay.io/keycloak/keycloak:26.0")).toBeVisible();
  });

  test("links a replaced deployment to the one that replaced it", async ({ page }) => {
    await open(page, "/deployments/7db0e2f1");
    await expect(fact(page, "Replaced")).not.toHaveText("–");
    await fact(page, "Replaced by").getByRole("link", { name: "4c1e9a77" }).click();
    await expect(panel(page, "4c1e9a77")).toBeVisible();
  });

  test("S6: a failure comes first, and leads to the pods of an active cluster", async ({ page }) => {
    await open(page, "/deployments/c3b7e920");
    const it = panel(page, "c3b7e920");
    await expect(it.locator(".sp-scroll > *").first()).toContainText("The deployment failed");
    await expect(it).toContainText("deployment api was not ready after 300 seconds");
    await action(page, "Open cluster pods").click();
    await expect.poll(() => urlOf(page)).toBe("/clusters/3b9d2c44/pods");
  });

  test("no button to pods on a cluster that has none, or for a rejected one", async ({ page }) => {
    await open(page, "/deployments/2f60d1b8");
    await expect(fact(page, "Workflow run")).toHaveText("Failed at wave[1].ready, run 1179c0de");
    await expect(action(page, "Open cluster pods")).toHaveCount(0);
    await page.goto("/deployments/e91a5c3d");
    await expect(panel(page, "e91a5c3d")).toContainText("The deployment was not started");
    await expect(panel(page, "e91a5c3d")).toContainText("No images are recorded.");
    await expect(action(page, "Open cluster pods")).toHaveCount(0);
  });

  test("warns about a rollout that has no workflow run", async ({ page }) => {
    await open(page, `/deployments/${LONG}`);
    await expect(panel(page, "a8d41f07")).toContainText("Deployment in progress.");
    await page.route("**/api/workflows", (request) => request.fulfill({ json: { workflows: [] } }));
    await page.reload();
    await expect(panel(page, "a8d41f07")).toContainText("No workflow run for this deployment");
  });
});

test.describe("the actions", () => {
  for (const [id, shown] of [
    ["4c1e9a77", ["Retrigger", "Redeploy"]], // active
    ["61ab30c4", ["Cancel deployment", "Retrigger"]], // pending, on a cluster that is being created
    [LONG, ["Cancel deployment", "Retrigger", "Redeploy"]],
    ["2f60d1b8", ["Retrigger"]], // the cluster is about to be destroyed
    ["e91a5c3d", []], // rejected: nothing stored
    ["b05f7d18", ["Retrigger"]],
    ["d4e8a612", ["Retrigger"]], // destroyed
  ]) {
    test(`${id.slice(0, 8)} offers ${shown.join(", ") || "nothing"}`, async ({ page }) => {
      await open(page, `/deployments/${id}`);
      await expect(fact(page, "ID")).toContainText(id);
      await expect(fact(page, "Cluster").getByRole("link")).toBeVisible();
      for (const name of ["Cancel deployment", "Retrigger", "Redeploy"]) {
        await expect(action(page, name)).toHaveCount(shown.includes(name) ? 1 : 0);
      }
    });
  }

  for (const [name, path] of [["Retrigger", "retrigger"], ["Redeploy", "redeploy"]]) {
    test(`${name} sends one request, and opens the new deployment with a notice`, async ({ page }) => {
      const requests = watchRequests(page);
      await open(page, "/deployments/4c1e9a77", { before: { stepMs: 30000, delay: { [`POST /api/deployments/4c1e9a77/${path}`]: 300 } } });
      await action(page, name).click();
      await expect(dialog(page)).toContainText("You cannot undo this.");
      await dialog(page).getByRole("button", { name }).dblclick();
      await expect(notice(page)).toHaveText(/Started deployment [0-9a-f]{8}\./);
      expect(requests(`POST /api/deployments/4c1e9a77/${path}`)).toBe(1);
      expect(urlOf(page)).toMatch(/^\/deployments\/[0-9a-f-]{36}$/);
      await expect(dialog(page)).toHaveCount(0);
      const id = (await notice(page).textContent()).match(/[0-9a-f]{8}/)[0];
      await expect(panel(page, id)).toContainText("Pending");
      await expect(row(page, id)).toBeVisible();
    });
  }

  test("Cancel stays, says so, and follows with the rollback", async ({ page }) => {
    const requests = watchRequests(page);
    await open(page, `/deployments/${LONG}`, { before: { stepMs: 1000, delay: { "POST /api/deployments/*": 300 } } });
    await action(page, "Cancel deployment").click();
    await expect(dialog(page)).toContainText("rolls back every Deployment in the default namespace by one revision");
    await expect(dialog(page).getByRole("button", { name: "Keep deployment" })).toBeFocused();
    await dialog(page).getByRole("button", { name: "Cancel deployment" }).dblclick();
    await expect(notice(page)).toContainText("Cancelled deployment a8d41f07.");
    expect(requests(`POST /api/deployments/${LONG}/cancel`)).toBe(1);
    expect(urlOf(page)).toBe(`/deployments/${LONG}`);
    await expect(panel(page, "a8d41f07").locator(".sp-head")).toContainText("Cancelled");
    await expect(fact(page, "Rollback")).toContainText("Succeeded");
    await expect(action(page, "Cancel deployment")).toHaveCount(0);
    await expect(row(page, "a8d41f07")).toContainText("Cancelled");
  });

  for (const [name, button, path] of [
    ["Retrigger", "Retrigger", "retrigger"],
    ["Redeploy", "Redeploy", "redeploy"],
    ["Cancel deployment", "Cancel deployment", "cancel"],
  ]) {
    test(`F4: ${name} keeps the dialog open with the API's error`, async ({ page }) => {
      // Its cluster made active, with no run on it.
      await page.route("**/api/workflows", (request) => request.fulfill({ json: { workflows: [] } }));
      await open(page, "/deployments/61ab30c4", { before: { change: { clusters: { "orders-preview": { status: "active" } } } } });
      await page.route(`**/api/deployments/61ab30c4/${path}`, (request) => request.fulfill({ status: 409, json: { detail: "Not now" } }));
      await action(page, name).click();
      await dialog(page).getByRole("button", { name: button }).click();
      await expect(dialog(page).getByRole("alert")).toHaveText("Not now");
      await expect(dialog(page).getByRole("button", { name: button })).toBeEnabled();
      expect(urlOf(page)).toBe("/deployments/61ab30c4");
    });
  }

  test("a retrigger that starts nothing says so in the dialog", async ({ page }) => {
    await open(page, "/deployments/d4e8a612");
    await expect(fact(page, "Preset")).toHaveText("nightly");
    await action(page, "Retrigger").click();
    await expect(dialog(page)).toContainText("The preset is not used again.");
    await dialog(page).getByRole("button", { name: "Retrigger" }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText("Nothing was started. No matching rules found");
    expect(urlOf(page)).toBe("/deployments/d4e8a612");
  });

  const blocked = async (page, text) => {
    for (const name of ["Retrigger", "Redeploy"]) {
      await action(page, name).click();
      await expect(dialog(page)).toContainText(text);
      await expect(dialog(page).getByRole("button", { name })).toBeDisabled();
      await page.keyboard.press("Escape");
    }
  };
  const runsAre = (page, ...runs) => page.route("**/api/workflows", (request) => request.fulfill({ json: { workflows: runs } }));
  const on = (workflow, deployment_id) => ({ id: "r1", workflow, status: "running", cluster_id: "3b9d2c44", deployment_id });
  const allowed = async (page, ...texts) => {
    await action(page, "Redeploy").click();
    for (const text of texts) await expect(dialog(page)).toContainText(text);
    await expect(dialog(page).getByRole("button", { name: "Redeploy" })).toBeEnabled();
  };

  test("while another deployment runs on the cluster, a new one cannot be started, on both tabs", async ({ page }) => {
    await open(page, "/deployments/90cc12de");
    await blocked(page, "Deployment a8d41f07 is being deployed on this cluster.");
    await page.goto("/deployments/90cc12de/history");
    await blocked(page, "Deployment a8d41f07 is being deployed on this cluster.");
  });

  test("a rollback blocks, also after a cancel, until it is finished", async ({ page }) => {
    await open(page, `/deployments/${LONG}`, { before: { stepMs: 2500 } });
    await action(page, "Cancel deployment").click();
    await dialog(page).getByRole("button", { name: "Cancel deployment" }).click();
    await expect(notice(page)).toContainText("Cancelled");
    await action(page, "Redeploy").click();
    await expect(dialog(page)).toContainText("A rollback is running on this cluster.");
    await expect(dialog(page).getByRole("button", { name: "Redeploy" })).toBeDisabled();
    // The end of the run reaches the open dialog.
    await expect(dialog(page).getByRole("button", { name: "Redeploy" })).toBeEnabled();
  });

  test("another run is named", async ({ page }) => {
    await runsAre(page, on("destroy-cloud", null));
    await open(page, "/deployments/90cc12de");
    await blocked(page, "The cluster is being destroyed.");
  });

  test("a stuck sibling does not block", async ({ page }) => {
    await runsAre(page);
    await open(page, "/deployments/90cc12de");
    await allowed(page, "Seedpod deploys the same manifests");
    await expect(dialog(page)).not.toContainText("a8d41f07");
  });

  test("without the right to read runs, the dialog warns and the panel says so", async ({ page }) => {
    await open(page, "/deployments/90cc12de", { before: { fail: { "/api/workflows": 403 } } });
    await expect(fact(page, "Workflow run")).toHaveText("no data");
    await allowed(page, "Deployment a8d41f07 is at Deploying on this cluster.");
    await page.keyboard.press("Escape");
    await link(page, "a8d41f07").click();
    await expect(panel(page, "a8d41f07").locator(".sp-intro")).toHaveText("Deployment in progress.");
  });

  test("when neither can be read, the dialog says that it could not check", async ({ page }) => {
    await open(page, "/deployments/90cc12de", { before: { fail: { "/api/workflows": 403 } } });
    await page.route("**/api/deployments?cluster_id=*", (request) => request.fulfill({ status: 500, json: { detail: "Broken" } }));
    await page.reload();
    await allowed(page, "Seedpod could not check whether another deployment is running here.");
  });

  test("a deployment that waits on an active cluster says what to do", async ({ page }) => {
    await runsAre(page);
    await open(page, "/deployments/61ab30c4", { before: { change: { clusters: { "orders-preview": { status: "active" } } } } });
    // The banner waits a minute from the last change.
    await page.clock.fastForward("02:00");
    await expect(panel(page, "61ab30c4")).toContainText("This deployment is not starting");
    await expect(panel(page, "61ab30c4")).toContainText("Cancel it, then redeploy it.");
  });

  test("K3: focus stays in the panel when the button that opened the dialog is gone", async ({ page }) => {
    await open(page, `/deployments/${LONG}`);
    await action(page, "Cancel deployment").click();
    await dialog(page).getByRole("button", { name: "Cancel deployment" }).click();
    await expect(action(page, "Cancel deployment")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement.closest("[data-sp-layer]")?.getAttribute("aria-label") || document.activeElement.tagName)).toBe("a8d41f07");
  });

  test("E4: both lists failing in the same way is said once", async ({ page }) => {
    await openApp(page, "/deployments?show=all", { before: { fail: { "/api/deployments*": { status: 500, detail: "Broken" } } } });
    await expect(page.getByRole("alert")).toContainText("Could not load the deployments: Broken.");
    await expect(page.getByRole("alert")).not.toContainText("replaced");
  });
});

test.describe("live", () => {
  test("a change of status from elsewhere reaches the list and the panel", async ({ page }) => {
    await open(page, "/deployments/61ab30c4");
    await expect(panel(page, "61ab30c4").locator(".sp-head")).toContainText("Pending");
    const token = await page.evaluate(() => localStorage.getItem("auth_token"));
    await page.request.post("/api/deployments/61ab30c4/cancel", { headers: { Authorization: `Bearer ${token}` } });
    await expect(panel(page, "61ab30c4").locator(".sp-head")).toContainText("Cancelled");
    await expect(row(page, "61ab30c4")).toContainText("Cancelled");
  });

  test("E5: after a lost connection the list and the panel are read again", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await open(page, "/deployments/4c1e9a77");
    await expect(fact(page, "ID")).toBeVisible();
    await control({ stream: "down" });
    await expect(page.locator(".sp-nav-live")).toContainText("Reconnecting");
    const before = [requests("GET /api/deployments"), requests("GET /api/deployments/4c1e9a77")];
    await control({ stream: "up" });
    await expect(page.locator(".sp-nav-live")).toContainText("Live");
    await expect.poll(() => requests("GET /api/deployments")).toBeGreaterThan(before[0]);
    await expect.poll(() => requests("GET /api/deployments/4c1e9a77")).toBeGreaterThan(before[1]);
  });
});

test.describe("keyboard and layout", () => {
  test("K2, K3: Escape closes the dialog, then the panel, and focus returns", async ({ page }) => {
    await open(page, "/deployments");
    await link(page, "4c1e9a77").focus();
    await page.keyboard.press("Enter");
    await expect(panel(page, "4c1e9a77")).toBeVisible();
    await action(page, "Redeploy").click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(action(page, "Redeploy")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page, "4c1e9a77")).toHaveCount(0);
    await expect(link(page, "4c1e9a77")).toBeFocused();
  });

  for (const theme of ["dark", "light"]) {
    test(`${theme}: the shared rules on the list, the panel, the tab and a dialog`, async ({ page }) => {
      const check = async () => {
        await expectNoPageScroll(page);
        await expectNoNestedScroll(page);
        await expectOneFilledButton(page);
        await expectAxeClean(page);
      };
      await open(page, "/deployments", { theme });
      await check();
      await page.goto("/deployments/c3b7e920");
      await expect(action(page, "Open cluster pods")).toBeVisible();
      await check();
      await page.goto("/deployments/c3b7e920/history");
      await expect(panel(page, "c3b7e920").locator("tbody tr")).toHaveCount(1);
      await check();
      await page.goto(`/deployments/${LONG}`);
      await action(page, "Cancel deployment").click();
      await check();
    });
  }

  for (const width of [1440, 1280, 1100, 901]) {
    test(`at ${width} px the names can be read and the page does not scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const cut = (selector) =>
        page.locator(selector).evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
      await open(page, "/deployments?show=all");
      await expect(row(page, "d4e8a612")).toContainText("pr-209");
      await expectNoPageScroll(page);
      expect(await cut(".sp-level .sp-table-name b, .sp-level .sp-table-name small")).toEqual([]);
      if (width === 1440) expect(await cut(".sp-level .sp-clip, .sp-level .sp-table-scroll")).toEqual([]);
      for (const path of ["/deployments/c3b7e920", "/deployments/4c1e9a77/history"]) {
        await page.goto(path);
        await expect(page.locator(".sp-panel tbody tr").first()).toBeVisible();
        await expectNoPageScroll(page);
        expect(await cut(".sp-level .sp-table-name b, .sp-level .sp-table-name small")).toEqual([]);
        if (width === 1440) expect(await cut(".sp-panel .sp-clip, .sp-panel .sp-table-scroll")).toEqual([]);
        if (width === 1280) expect(await cut(".sp-panel .sp-table-scroll")).toEqual([]);
      }
    });
  }
});
