import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const row = (page, name) =>
  page.locator(".sp-level tbody tr").filter({ has: page.locator("b").getByText(name, { exact: true }) });
const names = (page) => page.locator(".sp-level tbody b").allTextContents();
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const dialog = (page) => page.getByRole("alertdialog");
const fact = (scope, label) =>
  scope.locator(".sp-facts > div").filter({ has: scope.page().locator(`dt:text-is("${label}")`) }).locator("dd");
const press = (scope, name) => scope.getByRole("button", { name, exact: true }).click();
const notice = (page) => page.locator(".sp-note");
const show = (page, label) => page.getByRole("group", { name: "Show" }).getByRole("button", { name: new RegExp(`^${label}( |$)`) });

const RULE = "main_stack_feature_branches";
const STRATEGY = "branch_discovery_with_fallback";

async function open(page, path = "/config", options) {
  const control = await openApp(page, path, options);
  await expect(page.locator(".sp-level tbody tr").first()).toBeAttached();
  return control;
}
async function checks(page) {
  await expectNoPageScroll(page);
  await expectNoNestedScroll(page);
  await expectOneFilledButton(page);
  await expectAxeClean(page);
}
/** The rules as the demo sends them, changed on the way. */
const changeRules = (page, change) =>
  page.route("**/api/config/rules", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    change(body);
    await route.fulfill({ response, json: body });
  });

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test.describe("the list", () => {
  test("has rules, profiles and strategies, with their marks and the facts of the whole", async ({ page }) => {
    await open(page);
    for (const column of ["Name", "Status", "Kind", "Matches", "File"]) {
      await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
    }
    expect((await names(page)).slice(0, 4)).toEqual([RULE, "release_tags", "web_2", "docs_branches"]);
    for (const label of ["All 10", "Rules 4", "Profiles 3", "Strategies 3"]) {
      await expect(page.getByRole("button", { name: label, exact: true })).toBeVisible();
    }
    await expect(row(page, RULE)).toContainText("Rule 1 of 4");
    await expect(row(page, RULE)).toContainText("exampleco-stack · feature/*, dev");
    await expect(row(page, RULE)).toContainText("Enabled");
    await expect(row(page, "docs_branches")).toContainText("Disabled");
    await expect(row(page, "exampleco-strict")).toContainText("Cannot deploy");
    await expect(row(page, "strict_branch")).toContainText("Not supported");
    await expect(row(page, STRATEGY)).toContainText("Default strategy");
    await expect(row(page, "exampleco-web-2")).toContainText("exampleco-web-2.yml");
    for (const text of ["Rules version 1.0: 3 enabled, 1 disabled.", "Ephemeral clusters are on. One lives 8h", `Default strategy: ${STRATEGY}.`]) {
      await expect(page.getByText(text)).toBeVisible();
    }
    await checks(page);
  });

  test("L8: group, filter and sort are in the URL, stay with a panel, and Back closes it", async ({ page }) => {
    await open(page);
    await show(page, "Profiles").click();
    await expect.poll(() => urlOf(page)).toBe("/config?show=profiles");
    await page.getByRole("searchbox", { name: "Filter config" }).fill("web");
    await page.getByRole("columnheader", { name: "Name", exact: true }).getByRole("button").click();
    expect(await names(page)).toEqual(["exampleco-web-2"]);
    await row(page, "exampleco-web-2").getByRole("link").click();
    await expect(panel(page, "exampleco-web-2")).toBeVisible();
    expect(urlOf(page)).toBe("/config/profiles/exampleco-web-2?show=profiles&q=web&sort=name");
    await page.reload();
    await expect(panel(page, "exampleco-web-2")).toBeVisible();
    await press(page, "Close panel");
    expect(urlOf(page)).toBe("/config?show=profiles&q=web&sort=name");
    await page.getByRole("searchbox", { name: "Filter config" }).fill("nothing");
    await expect(page.getByText('Nothing matches "nothing".')).toBeVisible();
  });

  test("Back and Escape close the panel, and focus goes back to the row", async ({ page }) => {
    await open(page);
    const link = row(page, "release_tags").getByRole("link");
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(panel(page, "release_tags")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page, "release_tags")).toBeHidden();
    await expect(link).toBeFocused();
    await link.click();
    await page.goBack();
    await expect(panel(page, "release_tags")).toBeHidden();
    expect(urlOf(page)).toBe("/config");
  });

  test("loading, failed and refused look different, and one kind can be missing", async ({ page }) => {
    const control = await openApp(page, "/config", { before: { fail: { "/api/config/*": 500 } } });
    await expect(page.getByRole("alert")).toContainText("Could not load the rules and profiles and strategies: Made to fail.");
    await control({ fail: { "/api/config/*": null } });
    await press(page, "Try again");
    await expect(row(page, RULE)).toBeVisible();

    await control({ fail: { "/api/config/rules": { status: 403, detail: "Insufficient permissions for operation: config:read" } } });
    await page.reload();
    await expect(row(page, "exampleco-stack")).toBeVisible();
    await expect(page.getByText("The rules are not shown: Insufficient permissions")).toBeVisible();
    await show(page, "Rules").click();
    await expect(page.getByText("There is nothing of this kind")).toBeHidden();
  });

  test("a failed default strategy is said", async ({ page }) => {
    await open(page, "/config", { before: { fail: { "/api/config/overview": 500 } } });
    await expect(page.getByText("The default strategy could not be read: Made to fail")).toBeVisible();
  });
});

test.describe("a rule", () => {
  test("says what it matches and does, and links to its profile", async ({ page }) => {
    await open(page, `/config/rules/${RULE}`);
    const box = panel(page, RULE);
    await expect(fact(box, "Repository")).toHaveText("exampleco-stack");
    await expect(fact(box, "Branch")).toHaveText("feature/*, dev");
    await expect(fact(box, "Order")).toHaveText("1 of 4");
    await expect(fact(box, "Action")).toHaveText("create_ephemeral");
    await expect(fact(box, "Environment")).toHaveText("ephemeral");
    await expect(fact(box, "Time to live")).toHaveText("1h");
    await expect(box).toContainText("The first enabled rule that matches decides");
    await checks(page);
    await fact(box, "Deployment profile").getByRole("link").click();
    await expect(panel(page, "exampleco-stack")).toBeVisible();
    expect(urlOf(page)).toBe("/config/profiles/exampleco-stack");
  });

  test("with a tag says so, warns of a missing profile and of keys nothing reads", async ({ page }) => {
    await open(page, "/config/rules/release_tags");
    const box = panel(page, "release_tags");
    await expect(fact(box, "Tag")).toHaveText("v*.*.*");
    await expect(box).toContainText("matched on the tag only");
    await expect(box).toContainText("no approval follows");
    await expect(fact(box, "Deployment profile").getByRole("link")).toHaveCount(0);
    await expect(box).toContainText("The profile ephemeral-stack is not on this server");
    await expect(box).toContainText("The server does not use: require_approval.");
  });

  test("says when ephemeral clusters are off", async ({ page }) => {
    await changeRules(page, (body) => (body.global_ephemeral_enabled = false));
    await open(page, `/config/rules/${RULE}`);
    await expect(panel(page, RULE)).toContainText("stops here and does nothing, whatever its branch");
    await expect(page.getByText("Ephemeral clusters are off. An enabled rule")).toBeAttached();
  });

  test("has the parsed YAML on a tab with its own URL", async ({ page }) => {
    await open(page, `/config/rules/${RULE}`);
    await page.getByRole("link", { name: "Parsed YAML" }).click();
    expect(urlOf(page)).toBe(`/config/rules/${RULE}/yaml`);
    const code = page.getByRole("group", { name: "Parsed YAML" });
    await expect(code).toContainText("It is not the file");
    await expect(code).toContainText('branch_pattern:\n  - "feature/*"\n  - dev');
    await checks(page);
    await page.goBack();
    await expect(fact(panel(page, RULE), "Order")).toBeVisible();
  });

  test("is disabled and enabled again, with what that undoes", async ({ page }) => {
    await open(page, `/config/rules/${RULE}`);
    const box = panel(page, RULE);
    await press(box, "Disable rule");
    await expect(dialog(page)).toContainText("Reloading the rules or restarting the server undoes this.");
    await expectOneFilledButton(page);
    await expectAxeClean(page);
    await press(dialog(page), "Disable rule");
    await expect(notice(page)).toContainText(`Disabled rule ${RULE}.`);
    await expect(box.locator(".sp-head-state")).toHaveText("Disabled");
    await press(box, "Enable rule");
    await press(dialog(page), "Enable rule");
    await expect(box.locator(".sp-head-state")).toHaveText("Enabled");
    await expect(box.getByRole("button", { name: "Disable rule" })).toBeVisible();
  });

  test("F4: a refused and a failed change stay in the dialog, and Escape gives focus back", async ({ page }) => {
    const control = await open(page, `/config/rules/${RULE}`);
    const post = "POST /api/rules/*";
    for (const [status, detail, text] of [
      [403, "Insufficient permissions for operation: config:reload", "Insufficient permissions for operation: config:reload"],
      [404, "rule 'x' not found", "rule 'x' not found"],
      [422, "Not this", "Not this"],
      [500, "Boom", "Boom. It may have been done"],
    ]) {
      await control({ fail: { [post]: { status, detail } } });
      await press(panel(page, RULE), "Disable rule");
      await press(dialog(page), "Disable rule");
      await expect(dialog(page).getByRole("alert")).toContainText(text);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
      await expect(panel(page, RULE).getByRole("button", { name: "Disable rule" })).toBeFocused();
    }
  });

  test("that is not there says so", async ({ page }) => {
    await open(page, "/config/rules/gone");
    await expect(panel(page, "gone")).toContainText("There is no rule with this name on this server.");
    await expect(panel(page, "gone").getByRole("button", { name: /able rule/ })).toHaveCount(0);
  });
});

test.describe("a rule that can never deploy", () => {
  test("is not marked enabled, in the list or in its panel", async ({ page }) => {
    await open(page, "/config/rules/release_tags");
    await expect(row(page, "release_tags").getByRole("img", { name: "Cannot deploy" })).toBeAttached();
    await expect(panel(page, "release_tags").locator(".sp-head-state")).toHaveText("Cannot deploy");
    await expect(panel(page, "release_tags")).toContainText("With no active cluster, no deployment is recorded.");
    await press(panel(page, "release_tags"), "Close panel");
    await expect(row(page, "release_tags")).toContainText("Cannot deploy");
    await expect(row(page, "docs_branches")).toContainText("Disabled");
  });

  test("claims nothing while the profiles could not be read", async ({ page }) => {
    await open(page, "/config", { before: { fail: { "/api/config/deployment-profiles": 500 } } });
    await expect(row(page, "release_tags")).toContainText("Enabled");
  });

  test("because the file of its profile is broken", async ({ page }) => {
    const why = "deployment profile 'exampleco-stack' failed to parse: line 1";
    await page.route("**/api/config/deployment-profiles**", async (route) => {
      if (route.request().url().endsWith("/exampleco-stack")) return route.fulfill({ status: 422, json: { detail: why } });
      const response = await route.fetch();
      const body = await response.json();
      delete body.deployment_profiles["exampleco-stack"];
      return route.fulfill({ response, json: { ...body, broken: { "exampleco-stack": why } } });
    });
    await open(page, `/config/rules/${RULE}`);
    const box = panel(page, RULE);
    await expect(box).toContainText("The file of the profile exampleco-stack is broken");
    await expect(box).not.toContainText("is not on this server");
    await expect(row(page, "exampleco-stack")).toContainText("The file is broken");
    await expect(row(page, "exampleco-web-2")).toBeAttached();
    await checks(page);
    await box.getByRole("link", { name: "Open profile" }).click();
    await expect(panel(page, "exampleco-stack")).toContainText(why);
  });

  test("because its strategy is empty", async ({ page }) => {
    await page.route("**/api/config/deployment-profiles**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const profile = body.config || body.deployment_profiles["exampleco-stack"];
      profile.resolution_strategy = "";
      await route.fulfill({ response, json: body });
    });
    await open(page, "/config/profiles/exampleco-stack");
    const box = panel(page, "exampleco-stack");
    await expect(box).toContainText('It names the strategy "" (empty)');
    await expect(fact(box, "Resolution strategy")).toHaveText('"" (empty)');
    await expect(row(page, RULE).getByRole("img", { name: "Cannot deploy" })).toBeAttached();
  });

  test("because ephemeral clusters are off says nothing about deploying", async ({ page }) => {
    await changeRules(page, (body) => (body.global_ephemeral_enabled = false));
    await open(page, `/config/rules/${RULE}`);
    await expect(panel(page, RULE)).toContainText("Nothing is deployed while ephemeral clusters are off.");
    await expect(panel(page, RULE)).not.toContainText("Deploys the branch");
    await expect(page.getByText("stops every update from its repositories")).toBeAttached();
  });
});

test.describe("an unusual rule name", () => {
  test("a name that is a number opens, with no button", async ({ page }) => {
    await changeRules(page, (body) => (body.rules[0].name = 2024));
    await open(page, "/config/rules/2024");
    await expect(panel(page, "2024")).toContainText("A rule whose name is not text cannot be enabled or disabled.");
    await expect(panel(page, "2024").getByRole("button", { name: /able rule/ })).toHaveCount(0);
  });

  test("a name of one dot opens, with no button", async ({ page }) => {
    await changeRules(page, (body) => (body.rules[0].name = "."));
    await open(page);
    await row(page, ".").getByRole("link").click();
    await expect(panel(page, ".")).toContainText("cannot be enabled or disabled from here");
    await page.reload();
    await expect(panel(page, ".")).toBeVisible();
  });
});

test.describe("a change and its dialog", () => {
  test("closes without waiting for the list to be read again", async ({ page }) => {
    const control = await open(page, `/config/rules/${RULE}`);
    await control({ delay: { "GET /api/config/rules": 5000 } });
    await press(panel(page, RULE), "Disable rule");
    await press(dialog(page), "Disable rule");
    await expect(dialog(page)).toBeHidden({ timeout: 2000 });
    await expect(panel(page, RULE).locator(".sp-head-state")).toHaveText("Disabled", { timeout: 10000 });
  });

  for (const [what, status, text] of [
    ["refused", 403, `Could not disable the rule ${RULE}: Not allowed`],
    ["unsure", 500, `The rule ${RULE} may have been disabled.`],
  ]) {
    test(`is told when it is ${what} after the dialog is gone`, async ({ page }) => {
      const control = await open(page);
      await row(page, RULE).getByRole("link").click();
      await control({ delay: { "POST /api/rules/*": 1000 }, fail: { "POST /api/rules/*": { status, detail: "Not allowed" } } });
      await press(panel(page, RULE), "Disable rule");
      await press(dialog(page), "Disable rule");
      await page.goBack();
      await expect(dialog(page)).toBeHidden();
      await expect(notice(page)).toContainText(text);
    });
  }

  test("shows each line of a refused rules file on a line of its own", async ({ page }) => {
    const control = await open(page);
    const detail = "Rule validation errors:\n  - Rule 'x' missing action\n  - Rule 'y' missing action";
    await control({ fail: { "POST /api/rules/reload": { status: 400, detail } } });
    await press(page, "Reload rules");
    await press(dialog(page), "Reload rules");
    await expect(dialog(page).getByRole("alert").locator("br")).toHaveCount(2);
    expect((await dialog(page).getByRole("alert").innerText()).split("\n")).toHaveLength(3);
  });
});

test.describe("reload rules", () => {
  test("undoes a disable, says the count, and reads the list again", async ({ page }) => {
    await open(page);
    await page.evaluate((name) => fetch(`/api/rules/${name}/disable`, { method: "POST", headers: { Authorization: `Bearer ${localStorage.auth_token}` } }), RULE);
    await page.reload();
    await expect(row(page, RULE)).toContainText("Disabled");
    const count = watchRequests(page);
    await press(page, "Reload rules");
    await expect(dialog(page)).toContainText("goes back to what the file says");
    await expectOneFilledButton(page);
    await press(dialog(page), "Reload rules");
    await expect(notice(page)).toContainText("Reloaded the rules: 4 rules, 3 enabled.");
    await expect(dialog(page)).toBeHidden();
    await expect(row(page, RULE)).toContainText("Enabled");
    expect(count("POST /api/rules/reload")).toBe(1);
  });

  test("shows the server's reason when the file is not valid, or the key may not", async ({ page }) => {
    const control = await open(page);
    for (const [status, detail] of [[400, "Rule validation errors:\n  - Rule 'x' missing action"], [403, "Insufficient permissions"]]) {
      await control({ fail: { "POST /api/rules/reload": { status, detail } } });
      await press(page, "Reload rules");
      await press(dialog(page), "Reload rules");
      await expect(dialog(page).getByRole("alert")).toContainText(detail.split("\n")[0]);
      await press(dialog(page), "Cancel");
    }
  });
});

test.describe("a profile", () => {
  test("has its facts, cluster and services", async ({ page }) => {
    await open(page, "/config/profiles/exampleco-stack");
    const box = panel(page, "exampleco-stack");
    await expect(fact(box, "Environment type")).toHaveText("ephemeral");
    await expect(fact(box, "Fallback branches")).toHaveText("dev, main");
    await expect(fact(box, "Provider")).toHaveText("digitalocean (the server's default)");
    await expect(fact(box, "Memory")).toHaveText("4 GB");
    const service = (name) =>
      page.locator(".sp-table-embed tbody tr").filter({ has: page.locator("b").getByText(name, { exact: true }) });
    await expect(service("api")).toContainText("Built from the branch, else a fallback branch");
    await expect(service("api")).toContainText("exampleco-api");
    await expect(service("postgres")).toContainText("postgres:16-alpine");
    await checks(page);
    await fact(box, "Resolution strategy").getByRole("link").click();
    await expect(panel(page, STRATEGY)).toBeVisible();
  });

  test("has the parsed YAML, not called the file", async ({ page }) => {
    await open(page, "/config/profiles/exampleco-web-2/yaml");
    const code = page.getByRole("group", { name: "Parsed YAML" });
    await expect(code).toContainText("It is not the file");
    await expect(code).toContainText('CLUSTER_ID: "{{ cluster_id }}"');
    await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
    await checks(page);
  });

  test("with a strategy the engine refuses says that it cannot be deployed", async ({ page }) => {
    await open(page, "/config/profiles/exampleco-strict");
    const box = panel(page, "exampleco-strict");
    await expect(box).toContainText("This profile cannot be deployed");
    await box.getByRole("link", { name: "Open strategy" }).click();
    await expect(panel(page, "strict_branch")).toContainText("This server does not support this strategy");
  });

  test("that is not there, and one that fails, read differently", async ({ page }) => {
    const control = await open(page, "/config/profiles/old-name");
    await expect(panel(page, "old-name")).toContainText("There is no profile with this name on this server.");
    await control({ fail: { "/api/config/deployment-profiles/exampleco-stack": 500 } });
    await page.goto("/config/profiles/exampleco-stack");
    await expect(panel(page, "exampleco-stack")).toContainText("Could not load it");
    await control({ fail: { "/api/config/deployment-profiles/exampleco-stack": null } });
    await press(panel(page, "exampleco-stack"), "Try again");
    await expect(fact(panel(page, "exampleco-stack"), "Version")).toHaveText("1.0");
  });
});

test.describe("a strategy", () => {
  test("says what the server takes from it", async ({ page }) => {
    await open(page, `/config/strategies/${STRATEGY}`);
    const box = panel(page, STRATEGY);
    await expect(fact(box, "Fallback branches in the file")).toHaveText("dev, main");
    await expect(fact(box, "Default strategy")).toHaveText("Yes");
    await expect(box).toContainText("takes its fallback branches from its profile");
    await expect(box).toContainText("How the file describes it");
    await checks(page);
  });

  test("that is not there says so", async ({ page }) => {
    await open(page, "/config/strategies/nope");
    await expect(panel(page, "nope")).toContainText("There is no resolution strategy with this name");
  });
});

test.describe("at 901", () => {
  test.use({ viewport: { width: 901, height: 800 } });

  test("list and panel have nothing out of reach", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("button", { name: "Reload rules" })).toBeInViewport();
    await expectNoPageScroll(page);
    await row(page, "exampleco-stack").getByRole("link").click();
    await expect(panel(page, "exampleco-stack")).toBeVisible();
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
  });
});

test("the light theme passes axe", async ({ page }) => {
  await open(page, "/config/rules/release_tags", { theme: "light" });
  await expect(panel(page, "release_tags")).toBeVisible();
  await expectAxeClean(page);
});
