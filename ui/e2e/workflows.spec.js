import { expect, test } from "@playwright/test";
import { RUN } from "../demo/workflows.js";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const named = (page, name) => page.locator("b, span.sp-mono").getByText(name, { exact: true });
const row = (page, sub) => page.locator(".sp-level tbody tr").filter({ has: page.getByText(sub, { exact: true }) });
const runRow = (page, n) => row(page, `Run ${n}c0de`);
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const runPanel = (page, workflow, n) => panel(page, `${workflow}, run ${n}c0de`);
const stepRow = (scope, path) => scope.locator("tbody tr").filter({ has: named(scope.page(), path) });
const fact = (scope, label) =>
  scope.locator(".sp-facts > div").filter({ has: scope.page().locator(`dt:text-is("${label}")`) }).locator("dd");
const at = (n) => `/workflows/${RUN[n]}`;
const READY = "wave%5B1%5D.ready";

async function open(page, path = "/workflows", options) {
  const control = await openApp(page, path, options);
  await expect(page.locator(".sp-level tbody tr").first()).toBeAttached();
  return control;
}

/** Changes what the server says of one run from now on. */
async function change(page, id, edit) {
  await page.route(`**/api/workflows/${id}`, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ json: edit(await answer.json()) });
  });
}
const withSteps = (run, path, more) => ({ ...run, steps: run.steps.map((step) => (step.path === path ? { ...step, ...more } : step)) });

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test.describe("the list", () => {
  test("has each run with its status, target by name, failed step, duration and start", async ({ page }) => {
    await open(page);
    for (const column of ["Workflow", "Status", "Target", "Failed step", "Duration", "Started"]) {
      await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
    }
    await expect(runRow(page, 1179)).toContainText("deploy-waves");
    await expect(runRow(page, 1179)).toContainText("Failed");
    await expect(runRow(page, 1179)).toContainText("wave[1].ready");
    await expect(runRow(page, 1179)).toContainText("5m 46s");
    await expect(runRow(page, 1179).getByRole("link", { name: "web-preview" })).toHaveAttribute("href", "/clusters/f04a6b18");
    await expect(runRow(page, 1179).getByRole("link", { name: "Deployment 2f60d1b8" })).toHaveAttribute("href", "/deployments/2f60d1b8");
    await expect(runRow(page, 1180).getByRole("link", { name: "scratch" })).toHaveAttribute("href", "/instances/e61f3a97");
    await expect(runRow(page, 1178)).toContainText("Blocked");
    await expect(runRow(page, 1177)).toContainText("Unknown");
    await expect(runRow(page, 1177)).toContainText("cannot tell whether the restore");
    await expect(runRow(page, 1174)).toContainText("Undo incomplete");
    await expect(runRow(page, 1173)).toContainText("May have left things");
    // Its cluster was destroyed later.
    await expect(runRow(page, 1175)).not.toContainText("Undo incomplete");
  });

  test("counts the duration of a run in progress", async ({ page }) => {
    await open(page);
    const cell = runRow(page, 1182).locator("td").nth(4);
    const first = await cell.textContent();
    await expect(cell).not.toHaveText(first, { timeout: 3000 });
  });

  test("has groups, a filter and a sort, all in the URL", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Needs attention 5" }).click();
    await expect.poll(() => urlOf(page)).toBe("/workflows?show=attention");
    await expect(page.locator(".sp-level tbody tr")).toHaveCount(5);
    await page.getByRole("button", { name: /^Running/ }).click();
    await expect(page.locator(".sp-level tbody tr")).toHaveCount(4);
    await page.getByRole("button", { name: /^All/ }).click();
    await page.getByLabel("Filter runs").fill("scratch");
    await expect(page.locator(".sp-level tbody tr")).toHaveCount(2);
    await page.getByRole("button", { name: "Duration", exact: true }).click();
    await expect.poll(() => urlOf(page)).toBe("/workflows?q=scratch&sort=took");
    await page.getByLabel("Filter runs").fill("nothing at all");
    await expect(page.locator(".sp-level")).toContainText('Nothing matches "nothing at all".');
  });

  test("reads again on a job event, and every few seconds while a run is active", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await open(page);
    const before = requests("GET /api/workflows");
    await control({ send: { type: "job_completed", data: { run_id: "x" } } });
    await expect.poll(() => requests("GET /api/workflows")).toBeGreaterThan(before);
    const then = requests("GET /api/workflows");
    await expect.poll(() => requests("GET /api/workflows"), { timeout: 14000 }).toBeGreaterThan(then);
  });

  test("says what could not be read", async ({ page }) => {
    await openApp(page, "/workflows", { before: { fail: { "/api/workflows": { status: 403, detail: "Not allowed: workflows:read" } } } });
    await expect(page.locator(".sp-level")).toContainText("Could not load the runs: Not allowed: workflows:read.");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.locator(".sp-level")).not.toContainText("There are no workflow runs yet.");
  });

  test("shows IDs when the names cannot be read", async ({ page }) => {
    await open(page, "/workflows", { before: { fail: { "/api/clusters": 403 } } });
    await expect(page.locator(".sp-level")).toContainText("The names of the clusters could not be read");
    await expect(runRow(page, 1179).getByRole("link", { name: "f04a6b18" })).toBeVisible();
  });
});

test.describe("the timers", () => {
  test("are a list of their own, with what each does, when, and what is overdue", async ({ page }) => {
    await open(page);
    await expect(page.locator(".sp-level")).toContainText("1 scheduled timer is overdue.");
    await page.getByRole("button", { name: /^Timers/ }).click();
    await expect.poll(() => urlOf(page)).toBe("/workflows/timers");
    await expect(page).toHaveTitle("Timers, Workflows, Seedpod");
    await expect(row(page, "Cluster").filter({ hasText: "web-preview" })).toContainText("Overdue by");
    await expect(row(page, "Cluster").filter({ hasText: "web-preview" })).toContainText("Starts to destroy the cluster.");
    await expect(row(page, "Cluster").filter({ hasText: "dev-stack" })).toContainText("time to live ends");
    await expect(row(page, "Instance").filter({ hasText: "build-1" })).toContainText("because its lease ends");
    await expect(row(page, "Instance").filter({ hasText: "build-1" })).toContainText(/In \dh/);
    await expect(page.getByRole("link", { name: "build-1" })).toHaveAttribute("href", "/instances/5d20b7c1");
    await page.goBack();
    await expect.poll(() => urlOf(page)).toBe("/workflows");
  });

  test("open by their address, and say when they cannot be read", async ({ page }) => {
    await openApp(page, "/workflows/timers", { before: { fail: { "/api/timers": { status: 500, detail: "Broken" } } } });
    await expect(page.locator(".sp-level")).toContainText("Could not load the timers: Broken.");
  });
});

test.describe("a run", () => {
  test("says what failed, with the step linked, and who started it", async ({ page }) => {
    await open(page);
    await runRow(page, 1180).getByRole("link", { name: /provision-instance-tart/ }).click();
    const run = runPanel(page, "provision-instance-tart", 1180);
    await expect(run).toContainText("Failed at ssh");
    await expect(run).toContainText("connection refused");
    await expect(fact(run, "Instance").getByRole("link", { name: "scratch" })).toBeVisible();
    await expect(fact(run, "Started by")).toHaveText("Seedpod; no person is recorded");
    await expect(fact(run, "Duration")).toHaveText("7m 20s");
    await expect(run.getByRole("link", { name: "Open step" })).toHaveAttribute("href", `${at(1180)}/steps/ssh`);
    await expect(page).toHaveTitle("provision-instance-tart, run 1180c0de, Seedpod");
  });

  test("has the steps, with All, Failed and Undone, and a filter of their own", async ({ page }) => {
    await open(page, `${at(1180)}/steps`);
    const run = runPanel(page, "provision-instance-tart", 1180);
    await expect(run.locator("tbody tr")).toHaveCount(6);
    await expect(stepRow(run, "create")).toContainText("Done");
    await expect(stepRow(run, "boot")).toContainText("Not started");
    await run.getByRole("button", { name: "Failed 1" }).click();
    await expect(run.locator("tbody tr")).toHaveCount(1);
    await run.getByRole("button", { name: "Undone 1" }).click();
    await expect(stepRow(run, "create")).toBeVisible();
    await run.getByRole("button", { name: "All 6" }).click();
    await run.getByLabel("Filter steps").fill("k3s");
    await expect(run.locator("tbody tr")).toHaveCount(2);
    expect(urlOf(page)).toBe(`${at(1180)}/steps`);
  });

  test("that is blocked says that it goes on by itself", async ({ page }) => {
    await open(page, at(1178));
    await expect(runPanel(page, "destroy-instance", 1178)).toContainText("Seedpod tries again by itself.");
  });

  test("that undoes, and was asked to cancel, says both", async ({ page }) => {
    await change(page, RUN["1180"], (run) => ({ ...run, status: "compensating", cancel_requested: true, finished_at: null }));
    await open(page, at(1180));
    const run = runPanel(page, "provision-instance-tart", 1180);
    await expect(run).toContainText("It now undoes what its steps made.");
    await expect(run).toContainText("The undo goes on to its end.");
    await expect(run.getByRole("button", { name: /cancel/i })).toHaveCount(0);
  });

  test("warns when the undo of a create did not finish, also on the step", async ({ page }) => {
    await open(page, at(1174));
    const run = runPanel(page, "provision-digitalocean", 1174);
    await expect(run).toContainText("Something may be left behind");
    await expect(run).toContainText("The undo did not finish for create. What was made there may still be there and cost money.");
    await run.getByRole("link", { name: "Open step" }).click();
    await expect(fact(panel(page, "create"), "Undo")).toContainText("The undo failed. What this step made may still be there and cost money.");
  });

  test("warns when a provision ended on an internal error", async ({ page }) => {
    await open(page, at(1173));
    const run = runPanel(page, "provision-digitalocean", 1173);
    await expect(run).toContainText("internal error and undid nothing");
    await expect(run).toContainText("may still be there and cost money");
  });

  test("whose cluster was destroyed later does not warn", async ({ page }) => {
    await open(page, at(1175));
    const run = runPanel(page, "provision-digitalocean", 1175);
    await expect(run).toContainText("The cluster was destroyed later.");
    await expect(run).not.toContainText("Something may be left behind");
  });

  test("that was cancelled does not call it a failure", async ({ page }) => {
    await open(page, at(1172));
    const run = runPanel(page, "provision-instance-tart", 1172);
    await expect(run).toContainText("The run was cancelled at trust_host. It now undoes what its steps made.");
    await expect(run).not.toContainText("Failed at");
    await expect(run).not.toContainText("Cancel asked for");
  });

  test("says when a step failed and the run went on", async ({ page }) => {
    await open(page, at(1176));
    const run = runPanel(page, "destroy-cloud", 1176);
    await expect(run).toContainText("1 step failed, and the run went on");
    await run.getByRole("link", { name: "Open step" }).click();
    await expect(panel(page, "tailscale")).toContainText("Failed, and the run went on");
  });

  test("of a snapshot restore says why it has no steps", async ({ page }) => {
    await open(page, at(1177));
    const run = runPanel(page, "snapshot-restore", 1177);
    await expect(run).toContainText("A snapshot restore has no steps.");
    await expect(run).toContainText("Seedpod cannot tell whether it worked");
    await expect(fact(run, "Started by")).toHaveText("api:demo");
    await run.getByRole("link", { name: /^Steps/ }).click();
    await expect(run).toContainText("A snapshot restore has no steps.");
  });

  test("of another version of the file says that the rest is not known", async ({ page }) => {
    await change(page, RUN["1180"], (run) => ({ ...run, definition_matches: false }));
    await open(page, `${at(1180)}/steps`);
    await expect(runPanel(page, "provision-instance-tart", 1180)).toContainText("Steps that have not started are not known");
  });

  test("that is not there says so and keeps the list", async ({ page }) => {
    await open(page, "/workflows/none");
    await expect(panel(page, "Run none")).toContainText("There is no run with this ID");
    await expect(runRow(page, 1181)).toBeVisible();
  });

  test("that cannot be read says so and keeps the list", async ({ page }) => {
    await open(page, at(1181), { before: { fail: { [`/api/workflows/${RUN["1181"]}`]: { status: 500, detail: "Broken" } } } });
    await expect(runPanel(page, "deploy-waves", 1181)).toContainText("Could not load the run");
    await expect(runPanel(page, "deploy-waves", 1181)).toContainText("Broken");
  });

  test("in progress is read again on its own events, and also without any", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await open(page, at(1182));
    const path = `GET /api/workflows/${RUN["1182"]}`;
    const run = runPanel(page, "provision-digitalocean", 1182);
    await expect(run).toContainText("Running ssh");
    await control({ send: { type: "workflow_progress", data: { run_id: "other", step_path: "ssh", message: "other" } } });
    const before = requests(path);
    await control({
      send: { type: "workflow_progress", data: { run_id: RUN["1182"], step_path: "ssh", message: "ssh, waiting" } },
    });
    await expect.poll(() => requests(path)).toBeGreaterThan(before);
    await expect(run).toContainText("ssh, waiting");
    await change(page, RUN["1182"], (value) => ({ ...value, status: "succeeded", finished_at: value.started_at }));
    await expect(run.locator(".sp-head-state")).toHaveText("Succeeded", { timeout: 8000 });
  });
});

test.describe("a step", () => {
  test("shows the failure, the verb, the attempt, the duration, the undo and its times", async ({ page }) => {
    await open(page, `${at(1179)}/steps/${READY}`);
    const step = panel(page, "wave[1].ready");
    await expect(step).toContainText("Timed out");
    await expect(fact(step, "Does")).toHaveText("deploy.await_wave");
    await expect(fact(step, "Attempt")).toHaveText("1");
    await expect(fact(step, "Duration")).toHaveText("48s");
    await expect(fact(step, "Undo")).toHaveText("This step has no undo");
    await expect(fact(step, "Checks every")).toHaveText("5 seconds");
    await expect(fact(step, "Gives up after")).toHaveText("5 minutes");
  });

  test("gives the attempt of how many", async ({ page }) => {
    await change(page, RUN["1180"], (run) => withSteps(run, "trust_host", { status: "running", attempt: 2 }));
    await open(page, `${at(1180)}/steps/trust_host`);
    await expect(fact(panel(page, "trust_host"), "Attempt")).toHaveText("2 of 3");
  });

  test("has its input and output, and says which values are not sent", async ({ page }) => {
    await open(page, `${at(1179)}/steps/${READY}/input`);
    const step = panel(page, "wave[1].ready");
    await expect(step).toContainText("Some values are not shown, because they could hold secrets.");
    await expect(stepRow(step, "kubeconfig")).toContainText("Not shown");
    await expect(stepRow(step, "deployments")).toContainText("api, worker");
    await step.getByRole("link", { name: "Output" }).click();
    await expect.poll(() => urlOf(page)).toBe(`${at(1179)}/steps/${READY}/output`);
    await expect(step).toContainText("This step has no output yet.");
    await page.goto(`${at(1179)}/steps/kubecfg/output`);
    await expect(stepRow(panel(page, "kubecfg"), "kubeconfig")).toContainText("Not shown");
  });

  test("shows a map a line for each entry, and no input before it starts", async ({ page }) => {
    await open(page, `${at(1179)}/steps/audit/output`);
    const images = stepRow(panel(page, "audit"), "resolved_images");
    await expect(images.getByText("api: ghcr.io/exampleco/api:b5bb832", { exact: true })).toBeVisible();
    await expect(images.getByText("worker: ghcr.io/exampleco/worker:b5bb832", { exact: true })).toBeVisible();
    await page.goto(`${at(1180)}/steps/boot/input`);
    await expect(panel(page, "boot")).toContainText("This step has not started.");
  });

  test("of a loop whose rounds are not known says that it repeats", async ({ page }) => {
    await change(page, RUN["1180"], (run) =>
      withSteps(run, "boot", { path: "wave[*].apply", repeats: true }),
    );
    await open(page, `${at(1180)}/steps/wave%5B*%5D.apply`);
    await expect(panel(page, "wave[*].apply")).toContainText("Repeats for each wave. The number is not known yet.");
  });

  test("that runs shows what it last said", async ({ page }) => {
    const control = await open(page, `${at(1182)}/steps/ssh`);
    await control({ send: { type: "workflow_progress", data: { run_id: RUN["1182"], step_path: "ssh", message: "no answer yet" } } });
    await expect(panel(page, "ssh").getByRole("status")).toHaveText("no answer yet");
  });

  test("that is not there says so", async ({ page }) => {
    await open(page, `${at(1180)}/steps/nothing`);
    await expect(panel(page, "nothing")).toContainText("There is no such step");
  });
});

test.describe("L8 and the keyboard", () => {
  test("a step's address survives a reload, and Back closes the last thing opened", async ({ page }) => {
    await open(page);
    await runRow(page, 1179).getByRole("link", { name: /deploy-waves/ }).click();
    const run = runPanel(page, "deploy-waves", 1179);
    await run.getByRole("link", { name: /^Steps/ }).click();
    await run.getByRole("link", { name: /wave\[1\]\.ready/ }).click();
    await expect.poll(() => urlOf(page)).toBe(`${at(1179)}/steps/${READY}`);
    await page.reload();
    await expect(panel(page, "wave[1].ready")).toContainText("Timed out");
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("wave[1].ready");
    await page.goBack();
    await expect.poll(() => urlOf(page)).toBe(`${at(1179)}/steps`);
    await expect(panel(page, "wave[1].ready")).toHaveCount(0);
    await page.goBack();
    await expect.poll(() => urlOf(page)).toBe(at(1179));
    await page.goBack();
    await expect.poll(() => urlOf(page)).toBe("/workflows");
    await expect(run).toHaveCount(0);
  });

  test("Escape closes the step, then the run, and focus goes back", async ({ page }) => {
    await open(page, "/workflows?q=deploy");
    const link = runRow(page, 1179).getByRole("link", { name: /deploy-waves/ });
    await link.focus();
    await page.keyboard.press("Enter");
    const run = runPanel(page, "deploy-waves", 1179);
    await run.getByRole("link", { name: /^Steps/ }).press("Enter");
    const step = run.getByRole("link", { name: /wave\[1\]\.ready/ });
    await step.press("Enter");
    await expect(panel(page, "wave[1].ready")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect.poll(() => urlOf(page)).toBe(`${at(1179)}/steps?q=deploy`);
    await expect(step).toBeFocused();
    await page.keyboard.press("Escape");
    await expect.poll(() => urlOf(page)).toBe("/workflows?q=deploy");
    await expect(link).toBeFocused();
  });

  test("the deployment panel links to its run", async ({ page }) => {
    await openApp(page, "/deployments/2f60d1b8");
    await page.getByRole("link", { name: "Failed at wave[1].ready, run 1179c0de" }).click();
    await expect.poll(() => urlOf(page)).toBe(at(1179));
    await expect(runPanel(page, "deploy-waves", 1179)).toBeVisible();
  });
});

test.describe("at 901 px", () => {
  test.use({ viewport: { width: 901, height: 800 } });
  test("a step and its run are in reach, and the page does not scroll", async ({ page }) => {
    await open(page, `${at(1179)}/steps/${READY}`);
    await expect(panel(page, "wave[1].ready").getByRole("button", { name: "Close panel" })).toBeInViewport();
    await expect(runPanel(page, "deploy-waves", 1179).getByLabel("Filter steps")).toBeInViewport();
    await expectNoPageScroll(page);
    await panel(page, "wave[1].ready").getByRole("button", { name: "Close panel" }).click();
    await runPanel(page, "deploy-waves", 1179).getByRole("button", { name: "Close panel" }).click();
    await expect(page.getByRole("button", { name: /^Timers/ })).toBeVisible();
    await expectNoPageScroll(page);
  });
});

for (const theme of ["dark", "light"]) {
  for (const [name, path] of [
    ["the list", "/workflows"],
    ["the timers", "/workflows/timers"],
    ["a run", at(1174)],
    ["its steps", `${at(1180)}/steps`],
    ["a step", `${at(1179)}/steps/${READY}`],
    ["an input", `${at(1179)}/steps/${READY}/input`],
  ]) {
    test(`C1, C5, K1, L1 and S7: ${name}, ${theme}`, async ({ page }) => {
      await open(page, path, { theme });
      if (path.includes(RUN["1179"]) || path.includes(RUN["1180"]) || path.includes(RUN["1174"])) {
        await expect(page.locator(".sp-panel .sp-body").last().locator(".sp-facts, tbody").first()).toBeVisible();
      }
      await expectNoPageScroll(page);
      await expectNoNestedScroll(page);
      await expectOneFilledButton(page);
      await expectAxeClean(page);
    });
  }
}
