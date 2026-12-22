import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const row = (page, name) => page.locator(".sp-level tbody tr").filter({ has: page.locator(`.sp-table-name[title^="${name},"]`) });
const link = (page, name) => row(page, name).locator("a.sp-table-name");
const names = (page) => page.locator(".sp-level tbody b").allTextContents();
const group = (page, name) => page.getByRole("group", { name: "Show" }).getByRole("button", { name });
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const dialog = (page) => page.getByRole("alertdialog");
/** The number that the app gives each entry of the history. */
const entry = (page) => page.evaluate(() => history.state.spAt);
const form = (page, name = "Create API key") => page.getByRole("dialog", { name });
const once = (page) => page.getByRole("dialog", { name: "Copy your new key" });
const action = (page, name) => page.getByRole("button", { name, exact: true });
const notice = (page) => page.locator(".sp-note");
const fact = (page, label) => page.locator(".sp-facts > div").filter({ has: page.locator(`dt:text-is("${label}")`) }).locator("dd");
const open = async (page, path, options) => {
  const control = await openApp(page, path, options);
  await expect(page.locator(".sp-level tbody tr").first()).toBeVisible();
  return control;
};
/** A call to the demo API with the key of this test. */
const call = async (page, method, url, data) => {
  const token = await page.evaluate(() => localStorage.getItem("auth_token"));
  return page.request.fetch(url, { method, data, headers: { Authorization: `Bearer ${token}` } });
};

const errors = [];
const logged = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  logged.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => logged.push(message.text()));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
  expect(logged.join("\n")).not.toContain("not-a-real-key");
});

test.describe("the list", () => {
  test("shows the keys that are not revoked, and the others on request", async ({ page }) => {
    await open(page, "/keys");
    for (const column of ["API key", "Status", "Environment", "Permissions", "Last used", "Expires"]) {
      await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
    }
    expect((await names(page)).sort()).toEqual(["admin", "build-bot", "ci-deploy", "nightly"]);
    await expect(row(page, "ci-deploy")).toContainText("Key 4");
    await expect(row(page, "ci-deploy")).toContainText("Active");
    await expect(row(page, "ci-deploy")).toContainText("All");
    await expect(row(page, "nightly")).toContainText("Expired");
    await group(page, /Revoked/).click();
    expect(await names(page)).toEqual(["old-laptop"]);
    expect(urlOf(page)).toBe("/keys?show=revoked");
    await group(page, /All/).click();
    await expect(group(page, /All/)).toHaveText(/All\s*5/);
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
    await expectAxeClean(page);
  });

  test("L8: URL, Back and reload", async ({ page }) => {
    await open(page, "/keys?show=all&sort=name");
    await link(page, "ci-deploy").click();
    expect(urlOf(page)).toBe("/keys/4?show=all&sort=name");
    await expect(panel(page, "ci-deploy")).toBeVisible();
    await page.reload();
    await expect(fact(page, "Note")).toHaveText("Starts deployments from the build pipeline.");
    await page.goBack();
    await expect(panel(page, "ci-deploy")).toHaveCount(0);
    expect(urlOf(page)).toBe("/keys?show=all&sort=name");
  });

  test("failures are said, with Try again", async ({ page }) => {
    const control = await openApp(page, "/keys", {
      before: { fail: { "/api/keys": { status: 403, detail: "operation affects every environment; key is scoped to 'staging'" } } },
    });
    await expect(page.getByRole("alert")).toContainText("key is scoped to 'staging'");
    await expect(page.getByText("There are no")).toHaveCount(0);
    await control({ fail: { "/api/keys": null } });
    await action(page, "Try again").click();
    await expect(row(page, "ci-deploy")).toBeVisible();
    await page.goto("/keys/999");
    await expect(panel(page, "Key 999")).toContainText("There is no key with this ID.");
    await control({ fail: { "/api/keys/4": { status: 500, detail: "Broken" } } });
    await link(page, "ci-deploy").click();
    await expect(panel(page, "ci-deploy")).toContainText("Could not refresh");
    await expect(panel(page, "ci-deploy")).toContainText("Broken");
  });
});

test.describe("one key", () => {
  test("shows its facts and what it allows", async ({ page }) => {
    await open(page, "/keys/4");
    await expect(panel(page, "ci-deploy")).toContainText("Active");
    await expect(fact(page, "Key")).toHaveText("Key 4");
    await expect(fact(page, "Environment")).toHaveText("All");
    await expect(fact(page, "Last used")).toHaveText("40m ago");
    await expect(fact(page, "Created")).toContainText("by sam");
    await expect(fact(page, "Expires")).toContainText("in ");
    await expect(panel(page, "ci-deploy")).toContainText("deployments:trigger");
    await expect(panel(page, "ci-deploy")).toContainText("Trigger manual deployments");
    await expect(panel(page, "ci-deploy")).toContainText("Permissions cannot be changed.");
    await expectOneFilledButton(page);
    await expectAxeClean(page);
  });

  test("says what a powerful key can do, and which key is the only admin", async ({ page }) => {
    await open(page, "/keys/1");
    await expect(panel(page, "admin")).toContainText("The only key that can manage keys");
    await expect(panel(page, "admin")).toContainText("You are logged in with it. It expires on");
    // Once: the row of "*" says it.
    await expect(panel(page, "admin")).toContainText("Everything, also creating and revoking keys");
    await expect(panel(page, "admin")).not.toContainText("A key with * can do everything");
  });

  test("the warning about a powerful key is in view at whichever box is ticked", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, "/keys");
    await action(page, "Create key").click();
    const create = form(page, "Create API key");
    for (const name of ["clusters:delete", "secrets:read", "snapshots:create", "kubeconfig:read"]) {
      const box = create.getByRole("checkbox", { name: new RegExp(`^${name}`) });
      await box.check();
      await expect(create.getByText("A powerful key")).toBeInViewport({ ratio: 1 });
      await expect(box).toBeInViewport();
      if (name === "snapshots:create") await page.screenshot({ path: process.env.STAY_SHOT || "test-results/stay.png" });
      await box.uncheck();
    }
  });

  test("a revoked key has no actions", async ({ page }) => {
    await open(page, "/keys/2?show=all");
    await expect(panel(page, "old-laptop")).toContainText("This key is revoked. It cannot be brought back.");
    await expect(action(page, "Edit")).toHaveCount(0);
    await expect(action(page, "Revoke")).toHaveCount(0);
  });

  test("edits the note and the expiry, and nothing else", async ({ page }) => {
    const sent = [];
    page.on("request", (request) => request.method() === "PATCH" && sent.push(request.postDataJSON()));
    const control = await open(page, "/keys/4");
    await action(page, "Edit").click();
    const edit = form(page, "Edit ci-deploy");
    await expect(action(page, "Save changes")).toBeDisabled();
    await expect(edit).toContainText("can be moved, but not removed");
    await edit.getByRole("textbox", { name: "Note (optional)" }).fill("");
    await edit.getByLabel("New expiry (optional)").fill("2020-01-01T10:00");
    await action(page, "Save changes").click();
    await expect(edit).toContainText("Choose a time in the future.");
    expect(sent).toEqual([]);
    await edit.getByLabel("New expiry (optional)").fill("2031-05-01T10:00");
    await control({ fail: { "PATCH /api/keys/4": { status: 400, detail: "Broken" } } });
    await action(page, "Save changes").click();
    await expect(edit.getByRole("alert")).toContainText("Broken");
    await control({ fail: { "PATCH /api/keys/4": null } });
    await action(page, "Save changes").click();
    await expect(notice(page)).toContainText("Saved the changes to ci-deploy.");
    expect(sent.at(-1).description).toBe("");
    expect(sent.at(-1).expires_at).toMatch(/^2031-05-01T.*Z$/);
    await expect(fact(page, "Expires")).toContainText("May 2031");
    await expect(fact(page, "Note")).toHaveText("–");
  });

  test("a half-typed expiry is not dropped", async ({ page }) => {
    const requests = watchRequests(page);
    await open(page, "/keys/4");
    await action(page, "Edit").click();
    const edit = form(page, "Edit ci-deploy");
    const expiry = edit.getByLabel("New expiry (optional)");
    await expiry.focus();
    await page.keyboard.type("1");
    expect(await expiry.evaluate((input) => [input.value, input.validity.badInput])).toEqual(["", true]);
    await edit.getByRole("textbox", { name: "Note (optional)" }).fill("A new note.");
    await action(page, "Save changes").click();
    await expect(edit).toContainText("Give a date and a time.");
    expect(requests("PATCH /api/keys/4")).toBe(0);
    // It is a change of its own too.
    await edit.getByRole("textbox", { name: "Note (optional)" }).fill("Starts deployments from the build pipeline.");
    await expect(action(page, "Save changes")).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(edit).toBeVisible();
  });

  test("a failed edit or revoke says what may have happened, also without its form", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await open(page, "/keys");
    await link(page, "ci-deploy").click();
    await control({ delay: { "PATCH /api/keys/4": 600 }, fail: { "PATCH /api/keys/4": { status: 500, detail: "Broken" } } });
    await action(page, "Edit").click();
    await form(page, "Edit ci-deploy").getByRole("textbox", { name: "Note (optional)" }).fill("Other.");
    const before = requests("GET /api/keys");
    await action(page, "Save changes").click();
    await page.goBack();
    await expect(form(page, "Edit ci-deploy")).toHaveCount(0);
    await expect(notice(page)).toContainText("No answer came. The changes to ci-deploy may have been saved.");
    expect(requests("GET /api/keys")).toBeGreaterThan(before);

    await link(page, "ci-deploy").click();
    await control({ fail: { "DELETE /api/keys/4": { status: 503, detail: "Down" } } });
    await action(page, "Revoke").click();
    await action(page, "Revoke key").click();
    await expect(dialog(page).getByRole("alert")).toHaveText("No answer came. The key ci-deploy may have been revoked.");
  });

  test("an expired key can be given more time", async ({ page }) => {
    await open(page, "/keys/7");
    await expect(panel(page, "nightly")).toContainText("Expired");
    await action(page, "Edit").click();
    await expect(form(page, "Edit nightly")).toContainText("A later time makes this expired key work again.");
    await form(page, "Edit nightly").getByLabel("New expiry (optional)").fill("2031-05-01T10:00");
    await action(page, "Save changes").click();
    await expect(panel(page, "nightly")).toContainText("Active");
  });
});

test.describe("revoke", () => {
  test("an ordinary key", async ({ page }) => {
    const control = await open(page, "/keys/4");
    await action(page, "Revoke").click();
    await expect(dialog(page)).toContainText("refused from its next request. This cannot be undone.");
    await expect(dialog(page)).not.toContainText("logged in");
    await expect(action(page, "Cancel")).toBeFocused();
    await expectOneFilledButton(page);
    await control({ fail: { "DELETE /api/keys/4": { status: 404, detail: "api key 4 not found" } } });
    await action(page, "Revoke key").click();
    await expect(dialog(page).getByRole("alert")).toContainText("api key 4 not found");
    await control({ fail: { "DELETE /api/keys/4": null } });
    await action(page, "Revoke key").click();
    await expect(notice(page)).toContainText("Revoked the key ci-deploy.");
    await expect(panel(page, "ci-deploy")).toContainText("Revoked");
    await expect(row(page, "ci-deploy")).toHaveCount(0); // not among the current ones
  });

  test("the only admin key needs a tick, and says there is no way back", async ({ page }) => {
    await open(page, "/keys/1");
    await action(page, "Revoke").click();
    await expect(dialog(page)).toContainText("and you are logged in with it");
    await expect(dialog(page)).toContainText("Only a change to the server's database can undo it.");
    await expect(dialog(page)).toContainText("A live event stream that it has open now stays open.");
    await expect(action(page, "Revoke key")).toBeDisabled();
    await dialog(page).getByRole("checkbox", { name: "Lock everybody out of key management" }).check();
    await expect(action(page, "Revoke key")).toBeEnabled();
  });

  test("one of two admin keys may be yours; if it was, the login shows", async ({ page }) => {
    const control = await open(page, "/keys/1");
    await call(page, "POST", "/api/keys", { username: "second", permissions: ["*"] });
    await page.reload();
    await link(page, "admin").waitFor();
    await action(page, "Revoke").click();
    await expect(dialog(page)).toContainText("Seedpod does not say which key you use.");
    await expect(dialog(page).getByRole("checkbox")).toHaveCount(0);
    // As the server does for a revoked key, from the next read of the list.
    await control({ delay: { "DELETE /api/keys/1": 300 } });
    await action(page, "Revoke key").click();
    await control({ fail: { "GET /api/keys": { status: 401, detail: "Invalid or expired API key" } } });
    await expect(page.getByText("API Key", { exact: false }).first()).toBeVisible();
    await expect(page.locator(".sp-app")).toHaveCount(0);
  });

  test("says when the other keys could not be read", async ({ page }) => {
    const control = await open(page, "/keys/1");
    await expect(panel(page, "admin")).toBeVisible();
    await control({ fail: { "GET /api/keys": { status: 500, detail: "Broken" } } });
    await action(page, "Revoke").click();
    await expect(dialog(page)).toContainText("The other keys could not be read");
  });
});

test.describe("create", () => {
  const fill = async (page, name = "ci-new") => {
    await form(page).getByRole("textbox", { name: "Name" }).fill(name);
    await form(page).getByRole("checkbox", { name: "deployments:read" }).check();
  };
  const openForm = async (page, path = "/keys") => {
    const control = await open(page, path);
    if (path === "/keys") await action(page, "Create key").first().click();
    await expect(form(page).getByRole("checkbox", { name: "deployments:read" })).toBeVisible();
    return control;
  };
  const submit = (page) => form(page).getByRole("button", { name: "Create key", exact: true }).click();

  test("is a form over the list with its own URL", async ({ page }) => {
    await openForm(page);
    expect(urlOf(page)).toBe("/keys/create");
    await expect(form(page).getByRole("textbox", { name: "Name" })).toBeFocused();
    await expect(form(page).getByRole("combobox", { name: "Expires after" })).toHaveValue("8760");
    await expectAxeClean(page, { include: ".sp-form" });
    await page.goBack();
    await expect(form(page)).toHaveCount(0);
    await page.goForward();
    await page.reload();
    await page.keyboard.press("Escape");
    await expect(form(page)).toHaveCount(0);
    expect(urlOf(page)).toBe("/keys");
  });

  test("asks for a name and a permission, and says what is powerful", async ({ page }) => {
    await openForm(page);
    await submit(page);
    await expect(form(page)).toContainText("Give the key a name.");
    await expect(form(page)).toContainText("Choose at least one permission.");
    await expect(form(page)).toContainText("List secrets and show their values");
    await expect(form(page)).not.toContainText("metadata only");
    // Ticked far down the list, and seen: the warning stays in view.
    await form(page).getByRole("checkbox", { name: "secrets:read" }).check();
    const warning = form(page).getByText("This key can read secret values.");
    await expect(warning).toBeInViewport({ ratio: 1 });
    await form(page).getByRole("checkbox", { name: "*", exact: true }).check();
    await expect(form(page)).toContainText("create or revoke keys");
    await form(page).getByRole("checkbox", { name: "config:reload" }).check();
    await form(page).getByRole("combobox", { name: "Environment" }).selectOption("staging");
    await expect(form(page).getByRole("checkbox", { name: "config:reload" })).toBeDisabled();
    await expect(form(page)).toContainText("Needs a key for all environments");
    await expect(form(page)).toContainText("everything in staging");
    await form(page).getByRole("textbox", { name: "Name" }).fill("ci-deploy");
    await expect(form(page)).toContainText("Another key has this name.");
    await form(page).getByRole("checkbox", { name: "*", exact: true }).uncheck();
    await form(page).getByRole("checkbox", { name: "deployments:create" }).check();
    await form(page).getByRole("checkbox", { name: "snapshots:create" }).check();
    await expect(form(page)).toContainText("replace a cluster's data with a snapshot and start clusters, which cost money.");
  });

  test("sends the chosen permissions and shows the key once", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const sent = [];
    page.on("request", (request) => request.method() === "POST" && sent.push(request.postDataJSON()));
    await openForm(page);
    await fill(page);
    await form(page).getByRole("combobox", { name: "Environment" }).selectOption("staging");
    await submit(page);
    await expect(once(page)).toContainText("This is the only time Seedpod shows it.");
    expect(sent).toEqual([{ username: "ci-new", environment: "staging", description: null, expires_hours: 8760, permissions: ["deployments:read"] }]);
    const box = once(page).getByRole("textbox", { name: "API key" });
    const value = await box.inputValue();
    expect(value).toContain("not-a-real-key");
    expect(urlOf(page)).toBe("/keys");
    const kept = await page.evaluate(() => [location.href, document.title, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].join());
    expect(kept).not.toContain("not-a-real-key");
    await expectOneFilledButton(page);
    await expectAxeClean(page, { include: ".sp-form" });

    await once(page).getByRole("button", { name: "Copy", exact: true }).click();
    await expect(once(page)).toContainText("Copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value);
    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("no"))));
    await once(page).getByRole("button", { name: "Copy", exact: true }).click();
    await expect(once(page)).toContainText("Could not copy.");

    await action(page, "I have copied it").click();
    await expect(once(page)).toHaveCount(0);
    await expect(row(page, "ci-new")).toBeVisible();
    expect(await page.content()).not.toContain("not-a-real-key");
    await expect(page.locator(".sp-nav")).not.toHaveAttribute("inert", /.*/);
    await page.goBack();
    expect(await page.content()).not.toContain("not-a-real-key");
  });

  test("Escape, a click outside, the nav and Back do not lose the key", async ({ page }) => {
    await open(page, "/secrets");
    await page.getByRole("link", { name: "API keys" }).click();
    await action(page, "Create key").first().click();
    await fill(page);
    await submit(page);
    await expect(once(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".sp-scrim").click({ position: { x: 20, y: 200 } });
    await page.getByRole("link", { name: "Fleet" }).click({ force: true });
    await expect(once(page)).toBeVisible();
    expect(urlOf(page)).toBe("/keys");
    const at = await entry(page);
    const back = async () => {
      await page.goBack();
      await expect.poll(() => entry(page)).toBe(at); // taken back again
    };

    await back();
    await expect(dialog(page)).toContainText("Seedpod cannot show it again.");
    await expect(action(page, "Stay")).toBeFocused();
    expect(urlOf(page)).toBe("/keys");
    await action(page, "Stay").click();
    await back();
    await page.keyboard.press("Escape"); // the question only
    await expect(dialog(page)).toHaveCount(0);
    await expect(once(page).getByRole("textbox", { name: "API key" })).toHaveValue(/not-a-real-key/);
    await back();
    await action(page, "Leave").click();
    await expect(once(page)).toHaveCount(0);
    expect(urlOf(page)).toBe("/keys");
    await page.getByRole("link", { name: "Secrets" }).click();
    expect(urlOf(page)).toBe("/secrets");
  });

  test("Back while it is being created keeps the page, and the key arrives", async ({ page }) => {
    const control = await openForm(page);
    await control({ delay: { "POST /api/keys": 800 } });
    await fill(page);
    await submit(page);
    await expect(action(page, "Creating")).toBeDisabled();
    await page.goBack();
    await expect(once(page)).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
  });

  /** The secrets, then the keys, then the form: two entries to go back to, in two sections. */
  const makeKey = async (page) => {
    await open(page, "/secrets");
    await page.getByRole("link", { name: "API keys" }).click();
    await action(page, "Create key").first().click();
    await fill(page);
    await submit(page);
    await expect(once(page)).toBeVisible();
  };
  const held = async (page, at) => {
    await expect(dialog(page)).toContainText("Seedpod cannot show it again.");
    await expect.poll(() => entry(page)).toBe(at);
    expect(urlOf(page)).toBe("/keys");
    await expect(once(page).getByRole("textbox", { name: "API key" })).toHaveValue(/not-a-real-key/);
    await action(page, "Stay").click();
  };

  for (const [name, move] of [
    ["two Backs with no gap", () => (history.back(), history.back())],
    ["two entries back at once", () => history.go(-2)],
  ]) {
    test(`${name} do not lose the key`, async ({ page }) => {
      await makeKey(page);
      const at = await entry(page);
      await page.evaluate(move);
      await held(page, at);
      await page.evaluate(move); // and again
      await expect(dialog(page)).toBeVisible();
      await expect.poll(() => entry(page)).toBe(at);
      await action(page, "Leave").click();
      await expect(once(page)).toHaveCount(0);
      await page.goBack();
      await page.goBack();
      await expect(page.locator(".sp-nav")).not.toHaveAttribute("inert", /.*/);
      expect(urlOf(page)).toBe("/secrets");
      await expect(page.getByRole("button", { name: "Add secret" }).first()).toBeVisible();
    });
  }

  test("Forward to another section does not lose the key, and works after it is copied", async ({ page }) => {
    await open(page, "/keys");
    await action(page, "Create key").first().click();
    await expect(form(page).getByRole("checkbox", { name: "deployments:read" })).toBeVisible();
    await page.getByRole("link", { name: "Secrets" }).click();
    await page.goBack();
    await fill(page);
    await submit(page);
    await expect(once(page)).toBeVisible();
    const at = await entry(page);
    await page.evaluate(() => history.forward());
    await held(page, at);
    await action(page, "I have copied it").click();
    await expect(page.locator(".sp-nav")).not.toHaveAttribute("inert", /.*/);
    await page.goForward();
    expect(urlOf(page)).toBe("/secrets");
    await expect(page.getByRole("button", { name: "Add secret" }).first()).toBeVisible();
  });

  test("the close button asks before it throws the key away", async ({ page }) => {
    await openForm(page);
    await fill(page);
    await submit(page);
    await once(page).getByRole("button", { name: "Close form" }).click();
    await expect(dialog(page)).toContainText("Seedpod cannot show it again.");
    await action(page, "Stay").click();
    await expect(once(page).getByRole("textbox", { name: "API key" })).toHaveValue(/not-a-real-key/);
    await once(page).getByRole("button", { name: "Close form" }).click();
    await action(page, "Leave").click();
    await expect(once(page)).toHaveCount(0);
  });

  test("Back while a create is sent that then fails: the form stays, says why, and nothing stays locked", async ({ page }) => {
    await open(page, "/secrets");
    await page.getByRole("link", { name: "API keys" }).click();
    await action(page, "Create key").first().click();
    await fill(page);
    await call(page, "POST", "/demo/control", {
      delay: { "POST /api/keys": 800 },
      fail: { "POST /api/keys": { status: 400, detail: "unknown environment 'x'" } },
    });
    await submit(page);
    await expect(action(page, "Creating")).toBeDisabled();
    await page.goBack();
    await expect(form(page).getByRole("alert")).toContainText("unknown environment");
    await expect(dialog(page)).toHaveCount(0);
    expect(urlOf(page)).toBe("/keys/create");
    await expect(page.locator(".sp-nav")).not.toHaveAttribute("inert", /.*/);
    await page.goBack();
    await expect(form(page)).toHaveCount(0);
    await page.goBack();
    expect(urlOf(page)).toBe("/secrets");
  });

  for (const [name, broken] of [
    ["a 500", (page, control) => control({ fail: { "POST /api/keys": { status: 500, detail: "Broken" } } })],
    ["no answer", (page) => page.route("**/api/keys", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()))],
  ]) {
    test(`after ${name} the key may exist, and the list is read again`, async ({ page }) => {
      const requests = watchRequests(page);
      const control = await openForm(page);
      await broken(page, control);
      await fill(page);
      const before = requests("GET /api/keys");
      await submit(page);
      await expect(form(page).getByRole("alert")).toHaveText(
        "No answer came. The key may have been made. Check the list, and revoke it if it is there.",
      );
      await expect.poll(() => requests("GET /api/keys")).toBeGreaterThan(before);
      await expect(page.locator(".sp-nav")).not.toHaveAttribute("inert", /.*/);
    });
  }

  test("a refusal stays in the form", async ({ page }) => {
    const control = await openForm(page);
    await control({ fail: { "POST /api/keys": { status: 400, detail: "unknown environment 'x'" } } });
    await fill(page);
    await submit(page);
    await expect(form(page).getByRole("alert")).toContainText("unknown environment");
    await expect(form(page).getByRole("textbox", { name: "Name" })).toHaveValue("ci-new");
    await expect(page.locator(".sp-nav")).not.toHaveAttribute("inert", /.*/);
    await page.keyboard.press("Escape");
    await expect(form(page)).toBeVisible(); // K2
  });

  test("without permissions or environments it says so", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openApp(page, "/keys/create", {
      before: { fail: { "/api/permissions": { status: 500, detail: "No catalog" }, "/api/environments": { status: 500, detail: "No environments" } } },
    });
    await expect(form(page)).toContainText("No catalog");
    await expect(form(page)).toContainText("The list of environments could not be read: No environments.");
    await expect(form(page).getByRole("button", { name: "Create key" })).toBeDisabled();
    await control({ fail: { "/api/permissions": null } });
    await form(page).getByRole("button", { name: "Try again" }).click();
    await expect(form(page).getByRole("checkbox", { name: "deployments:read" })).toBeVisible();
    expect(requests("POST /api/keys")).toBe(0);
  });

  test("L9: at 901 px everything can be reached", async ({ page }) => {
    await page.setViewportSize({ width: 901, height: 700 });
    await openForm(page);
    await form(page).getByRole("checkbox", { name: "kubeconfig:read" }).check();
    await expect(form(page).getByRole("button", { name: "Create key" })).toBeInViewport();
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
  });
});
