import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const VALUE = "example-value-of-smtp_password";
const row = (page, name) => page.locator(".sp-level tbody tr").filter({ has: page.locator(`.sp-table-name[title^="${name}"]`) });
const link = (page, name) => row(page, name).locator("a.sp-table-name");
const names = (page) => page.locator(".sp-level tbody b").allTextContents();
const group = (page, name) => page.getByRole("group", { name: "Show" }).getByRole("button", { name });
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const dialog = (page) => page.getByRole("alertdialog");
const form = (page) => page.getByRole("dialog");
const action = (page, name) => page.getByRole("button", { name, exact: true });
const notice = (page) => page.locator(".sp-note");
const shown = (page, name = "SMTP_PASSWORD") => page.getByRole("textbox", { name: `Value of ${name}` });
const open = async (page, path, options) => {
  const control = await openApp(page, path, options);
  await expect(page.locator(".sp-level thead")).toBeVisible();
  await expect(page.locator(".sp-level tbody tr").first()).toBeVisible();
  return control;
};
/** Everything the app could keep or show a value in. */
const traces = (page) =>
  page.evaluate(() => [location.href, document.title, JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.body.innerHTML].join("\n"));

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
  expect(logged.join("\n")).not.toMatch(/example-value|typed-secret/);
});

test.describe("the list", () => {
  test("has one group per environment, and ephemeral first", async ({ page }) => {
    const requests = watchRequests(page);
    await open(page, "/secrets");
    for (const column of ["Secret", "Created", "Updated", "Key class"]) {
      await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
    }
    await expect(group(page, /Ephemeral/)).toHaveAttribute("aria-pressed", "true");
    await expect(group(page, /Ephemeral/)).toHaveText(/Ephemeral\s*2/);
    await expect(group(page, /Production/)).toContainText("🔒");
    expect(await names(page)).toEqual(["DNS_API_TOKEN", "REGISTRY_TOKEN"]);
    await group(page, /Staging/).click();
    await expect(row(page, "SMTP_PASSWORD")).toBeVisible();
    expect(urlOf(page)).toBe("/secrets?show=staging");
    await group(page, /Exampleco-dev/).click();
    await expect(page.getByText("There are no secrets in exampleco-dev yet.")).toBeVisible();
    expect(requests("GET /api/secrets?environment=production")).toBe(0);
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
    await expectAxeClean(page);
  });

  test("L8: URL, Back, reload, filter and sort", async ({ page }) => {
    await open(page, "/secrets?show=staging&sort=name&dir=desc");
    await expect(row(page, "SMTP_PASSWORD")).toBeVisible();
    expect(await names(page)).toEqual(["SMTP_PASSWORD", "OIDC_CLIENT_SECRET"]);
    await link(page, "SMTP_PASSWORD").click();
    await expect(panel(page, "SMTP_PASSWORD")).toBeVisible();
    expect(urlOf(page)).toBe("/secrets/staging/SMTP_PASSWORD?show=staging&sort=name&dir=desc");
    await expect(page).toHaveTitle("SMTP_PASSWORD, Seedpod");
    await page.reload();
    await expect(panel(page, "SMTP_PASSWORD")).toContainText("90d ago");
    await page.goBack();
    await expect(panel(page, "SMTP_PASSWORD")).toHaveCount(0);
    expect(urlOf(page)).toBe("/secrets?show=staging&sort=name&dir=desc");
  });

  test("a panel opened by its address closes to its environment", async ({ page }) => {
    await openApp(page, "/secrets/staging/SMTP_PASSWORD");
    await expect(panel(page, "SMTP_PASSWORD")).toBeVisible();
    await action(page, "Close panel").click();
    expect(urlOf(page)).toBe("/secrets?show=staging");
    await expect(row(page, "SMTP_PASSWORD")).toBeVisible();
  });

  test("failures: a refusal, a 500 with Try again, and no list of environments", async ({ page }) => {
    const control = await openApp(page, "/secrets", {
      before: { fail: { "/api/secrets": { status: 403, detail: "Insufficient permissions for operation: secrets:read" } } },
    });
    await expect(page.getByRole("alert")).toContainText("Insufficient permissions for operation: secrets:read");
    await expect(page.getByText("There are no secrets")).toHaveCount(0);
    await control({ fail: { "/api/secrets": { status: 500, detail: "Broken" } } });
    await action(page, "Try again").click();
    await expect(page.getByRole("alert")).toContainText("Broken");
    await control({ fail: { "/api/secrets": null, "/api/environments": { status: 500, detail: "No environments" } } });
    await page.reload();
    await expect(page.getByText("The list of environments could not be read: No environments.")).toBeVisible();
    // The server chooses "local" for a key for all environments.
    await expect(page.getByText("There are no secrets yet.")).toBeVisible();
    await page.goto("/secrets?show=staging");
    await expect(row(page, "SMTP_PASSWORD")).toBeVisible();
  });

  test("offers no group for an environment that the server does not name", async ({ page }) => {
    const requests = watchRequests(page);
    await open(page, "/secrets?show=other");
    await expect(group(page, /Ephemeral/)).toHaveAttribute("aria-pressed", "true");
    await expect(group(page, "Other")).toHaveCount(0);
    expect(await names(page)).toEqual(["DNS_API_TOKEN", "REGISTRY_TOKEN"]);
    await action(page, "Add secret").click();
    await expect(form(page).getByRole("combobox", { name: "Environment" })).toHaveValue("ephemeral");
    expect(requests("POST /api/secrets")).toBe(0);
  });
});

test.describe("the value", () => {
  test("is asked for only on a click, and is gone with the panel", async ({ page }) => {
    const requests = watchRequests(page);
    const reveal = "GET /api/secrets/staging/SMTP_PASSWORD/reveal";
    await open(page, "/secrets/staging/SMTP_PASSWORD");
    await expect(panel(page, "SMTP_PASSWORD")).toContainText("••••••••••");
    await expect(panel(page, "SMTP_PASSWORD")).toContainText("The server records each time a value is shown");
    expect(requests(reveal)).toBe(0);
    await action(page, "Show").click();
    await expect(shown(page)).toHaveValue(VALUE);
    expect(requests(reveal)).toBe(1);
    for (const place of [urlOf(page), await page.title()]) expect(place).not.toContain("example-value");
    await expectOneFilledButton(page);
    await expectAxeClean(page);

    await action(page, "Hide").click();
    await expect(shown(page)).toHaveCount(0);
    expect(await traces(page)).not.toContain(VALUE);

    // Another secret and back: it is masked again.
    await action(page, "Show").click();
    await expect(shown(page)).toBeVisible();
    await link(page, "OIDC_CLIENT_SECRET").click();
    await expect(panel(page, "OIDC_CLIENT_SECRET")).toContainText("••••••••••");
    expect(await traces(page)).not.toContain(VALUE);
    await page.goBack();
    await expect(panel(page, "SMTP_PASSWORD")).toContainText("••••••••••");
    await expect(shown(page)).toHaveCount(0);
    expect(requests(reveal)).toBe(2);
  });

  test("an answer that comes after the panel closed is dropped", async ({ page }) => {
    const control = await open(page, "/secrets/staging/SMTP_PASSWORD");
    await control({ delay: { "/api/secrets/staging/SMTP_PASSWORD/reveal": 500 } });
    await action(page, "Show").click();
    await action(page, "Close panel").click();
    await link(page, "SMTP_PASSWORD").click();
    await page.waitForTimeout(900);
    await expect(panel(page, "SMTP_PASSWORD")).toContainText("••••••••••");
    await expect(shown(page)).toHaveCount(0);
  });

  test("is hidden after a minute", async ({ page }) => {
    await page.clock.install();
    await open(page, "/secrets/staging/SMTP_PASSWORD");
    await action(page, "Show").click();
    await expect(shown(page)).toBeVisible();
    await page.clock.runFor(100); // the minute starts just after the value is drawn
    await page.clock.fastForward(58000);
    await expect(shown(page)).toBeVisible();
    await page.clock.fastForward(2000);
    await expect(shown(page)).toHaveCount(0);
  });

  test("a refusal is said", async ({ page }) => {
    const control = await open(page, "/secrets/staging/SMTP_PASSWORD");
    for (const [status, detail] of [[403, "Insufficient permissions for operation: secrets:read"], [500, "Broken"]]) {
      await control({ fail: { "/api/secrets/staging/SMTP_PASSWORD/reveal": { status, detail } } });
      await action(page, "Show").click();
      await expect(panel(page, "SMTP_PASSWORD").getByRole("alert")).toHaveText(detail);
    }
  });

  test("C7: copies on a page without https, where the browser has no clipboard", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, "/secrets/production/TLS_CERTIFICATE");
    const read = await page.evaluateHandle(() => navigator.clipboard.readText.bind(navigator.clipboard));
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    const copy = panel(page, "TLS_CERTIFICATE").locator(".sp-facts").getByRole("button", { name: "Copy", exact: true });
    await copy.click();
    await expect(panel(page, "TLS_CERTIFICATE").getByRole("button", { name: "Copied" })).toBeFocused();
    expect(await read.evaluate((get) => get())).toBe("TLS_CERTIFICATE");
  });

  test("copies, and says when it cannot", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, "/secrets/production/TLS_CERTIFICATE");
    await action(page, "Show").click();
    const box = shown(page, "TLS_CERTIFICATE");
    await expect(box).toHaveValue(/BEGIN EXAMPLE-----\nnot a real/);
    await panel(page, "TLS_CERTIFICATE").locator(".sp-section").getByRole("button", { name: "Copy", exact: true }).click();
    await expect(page.getByText("Copied.", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("not a real certificate");
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("no"));
      document.execCommand = () => false;
    });
    await panel(page, "TLS_CERTIFICATE").locator(".sp-section").getByRole("button", { name: "Copy", exact: true }).click();
    await expect(page.getByText("Could not copy. The value is selected: copy it yourself.")).toBeVisible();
    expect(await box.evaluate((el) => el.selectionEnd - el.selectionStart)).toBeGreaterThan(20);
  });
});

test.describe("add", () => {
  const fill = async (page, name, value) => {
    await form(page).getByRole("textbox", { name: "Name" }).fill(name);
    await form(page).getByRole("textbox", { name: "Value" }).fill(value);
  };
  const submit = (page, name = "Add secret") => form(page).getByRole("button", { name, exact: true }).click();

  test("adds to the chosen environment and opens it", async ({ page }) => {
    await open(page, "/secrets?show=staging");
    await action(page, "Add secret").click();
    await expect(form(page).getByRole("combobox", { name: "Environment" })).toHaveValue("staging");
    await submit(page);
    await expect(form(page)).toContainText("Give the secret a name.");
    await expect(form(page)).toContainText("Give a value.");
    await fill(page, "..", "typed-secret");
    await submit(page);
    await expect(form(page)).toContainText('Do not use "." or ".." alone.');
    await fill(page, "  NEW_TOKEN ", "typed-secret");
    await page.keyboard.press("Escape");
    await expect(form(page)).toBeVisible(); // K2: it has changes
    await expectAxeClean(page, { include: ".sp-form" });
    await submit(page);
    await expect(panel(page, "NEW_TOKEN")).toBeVisible();
    await expect(notice(page)).toContainText("Added NEW_TOKEN to staging.");
    await expect(row(page, "NEW_TOKEN")).toBeVisible();
    expect(urlOf(page)).toBe("/secrets/staging/NEW_TOKEN?show=staging");
    expect(await traces(page)).not.toContain("typed-secret");
  });

  test("does not replace a secret that exists", async ({ page }) => {
    const requests = watchRequests(page);
    await open(page, "/secrets?show=staging");
    await action(page, "Add secret").click();
    await fill(page, "SMTP_PASSWORD", "typed-secret");
    await submit(page);
    await expect(form(page)).toContainText("staging has a secret with this name.");
    expect(requests("POST /api/secrets")).toBe(0);
  });

  test("says when it cannot check the name, and sends on a second press", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await open(page, "/secrets?show=staging");
    await action(page, "Add secret").click();
    await control({ fail: { "GET /api/secrets": { status: 403, detail: "No permission: secrets:read" } } });
    await fill(page, "BLIND", "typed-secret");
    await submit(page);
    await expect(form(page).getByRole("alert")).toContainText("Could not check whether the name is taken: No permission: secrets:read.");
    expect(requests("POST /api/secrets")).toBe(0);
    await submit(page, "Add anyway");
    await expect(notice(page)).toContainText("Added BLIND to staging.");
  });

  test("a refusal stays in the form with what was typed", async ({ page }) => {
    await open(page, "/secrets", { before: { fail: { "POST /api/secrets": { status: 403, detail: "Insufficient permissions for operation: secrets:create" } } } });
    await action(page, "Add secret").click();
    await fill(page, "X", "typed-secret");
    await submit(page);
    await expect(form(page).getByRole("alert")).toContainText("secrets:create");
    await expect(form(page).getByRole("textbox", { name: "Name" })).toHaveValue("X");
    await action(page, "Cancel").click();
    await expect(action(page, "Add secret")).toBeFocused();
  });
});

test.describe("change and delete", () => {
  test("changes a value without reading the old one, and forgets a shown one", async ({ page }) => {
    const requests = watchRequests(page);
    await open(page, "/secrets/staging/SMTP_PASSWORD");
    await action(page, "Show").click();
    await expect(shown(page)).toBeVisible();
    await action(page, "Change value").click();
    await expect(form(page)).toContainText("Running clusters and instances keep the old value.");
    await expect(form(page)).toContainText("Redeploy uses the old one again");
    await expect(form(page).getByRole("textbox", { name: "Value" })).toHaveValue("");
    await form(page).getByRole("button", { name: "Change value" }).click();
    await expect(form(page)).toContainText("Give a value.");
    await form(page).getByRole("textbox", { name: "Value" }).fill("typed-secret-2");
    await form(page).getByRole("button", { name: "Change value" }).click();
    await expect(notice(page)).toContainText("Changed the value of SMTP_PASSWORD.");
    await expect(shown(page)).toHaveCount(0);
    expect(requests("GET /api/secrets/staging/SMTP_PASSWORD/reveal")).toBe(1);
    await action(page, "Show").click();
    await expect(shown(page)).toHaveValue("typed-secret-2");
  });

  test("shows the new value when asked for before the list is read again", async ({ page }) => {
    const control = await open(page, "/secrets/staging/SMTP_PASSWORD");
    await expect(action(page, "Show")).toBeVisible();
    await action(page, "Change value").click();
    await form(page).getByRole("textbox", { name: "Value" }).fill("typed-secret-2");
    await control({ delay: { "GET /api/secrets": 800 } });
    await form(page).getByRole("button", { name: "Change value" }).click();
    await expect(form(page)).toHaveCount(0);
    await action(page, "Show").click();
    await expect(shown(page)).toHaveValue("typed-secret-2");
    await page.waitForTimeout(1000); // past the slow read
    await expect(shown(page)).toHaveValue("typed-secret-2");
  });

  test("a failed change stays in the form", async ({ page }) => {
    await open(page, "/secrets/staging/SMTP_PASSWORD", { before: { fail: { "POST /api/secrets": { status: 400, detail: "crypto: PROD key not configured" } } } });
    await action(page, "Change value").click();
    await form(page).getByRole("textbox", { name: "Value" }).fill("typed-secret");
    await form(page).getByRole("button", { name: "Change value" }).click();
    await expect(form(page).getByRole("alert")).toContainText("PROD key not configured");
    await expect(form(page).getByRole("textbox", { name: "Value" })).toHaveValue("typed-secret");
  });

  test("deletes after a question that says what stays", async ({ page }) => {
    const control = await open(page, "/secrets/staging/SMTP_PASSWORD");
    await action(page, "Delete").click();
    await expect(dialog(page)).toContainText("cannot be undone");
    await expect(dialog(page)).toContainText("Running clusters and instances keep their copy");
    await expect(action(page, "Cancel")).toBeFocused();
    await expectOneFilledButton(page);
    await control({ fail: { "DELETE /api/secrets/*": { status: 403, detail: "Insufficient permissions for operation: secrets:delete" } } });
    await action(page, "Delete secret").click();
    await expect(dialog(page).getByRole("alert")).toContainText("secrets:delete");
    await control({ fail: { "DELETE /api/secrets/*": null } });
    await action(page, "Delete secret").click();
    await expect(notice(page)).toContainText("Deleted SMTP_PASSWORD.");
    await expect(row(page, "SMTP_PASSWORD")).toHaveCount(0);
    expect(urlOf(page)).toBe("/secrets?show=staging");
  });

  test("a secret that is not there, and one that the API cannot reach", async ({ page }) => {
    await open(page, "/secrets/staging/NOPE");
    await expect(panel(page, "NOPE")).toContainText("There is no secret with this name in staging.");
    await expect(action(page, "Delete")).toHaveCount(0);
    const token = await page.evaluate(() => localStorage.getItem("auth_token"));
    await page.request.post("/api/secrets", { data: { environment: "staging", key_name: "..", value: "v" }, headers: { Authorization: `Bearer ${token}` } });
    await page.goto("/secrets?show=staging");
    await link(page, "..").click();
    await expect(panel(page, "..")).toContainText("This secret cannot be shown or deleted here");
    await expect(action(page, "Show")).toHaveCount(0);
    await expect(action(page, "Delete")).toHaveCount(0);
    await expect(action(page, "Change value")).toBeVisible();
  });

  test('a secret with a "/" in its name can be shown and deleted', async ({ page }) => {
    await open(page, "/secrets?show=staging");
    const token = await page.evaluate(() => localStorage.getItem("auth_token"));
    await page.request.post("/api/secrets", { data: { environment: "staging", key_name: "a/b", value: VALUE }, headers: { Authorization: `Bearer ${token}` } });
    await page.goto("/secrets/staging/a%2Fb");
    await action(page, "Show").click();
    await expect(shown(page, "a/b")).toHaveValue(VALUE);
    await action(page, "Delete").click();
    await action(page, "Delete secret").click();
    await expect(notice(page)).toContainText("Deleted a/b.");
  });

  test("L9 and K2: at 901 px, and Escape closes the panel", async ({ page }) => {
    await page.setViewportSize({ width: 901, height: 700 });
    await open(page, "/secrets?show=staging");
    await link(page, "SMTP_PASSWORD").focus();
    await page.keyboard.press("Enter");
    await expect(panel(page, "SMTP_PASSWORD")).toBeVisible();
    await expectNoPageScroll(page);
    await expect(action(page, "Delete")).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(panel(page, "SMTP_PASSWORD")).toHaveCount(0);
    await expect(link(page, "SMTP_PASSWORD")).toBeFocused();
  });
});

test.describe("when the answer is bad or late", () => {
  const openSecret = async (page) => {
    const control = await open(page, "/secrets?show=staging");
    await link(page, "SMTP_PASSWORD").click();
    await expect(panel(page, "SMTP_PASSWORD")).toBeVisible();
    return control;
  };
  const change = async (page) => {
    await action(page, "Change value").click();
    await form(page).getByRole("textbox", { name: "Value" }).fill("typed-secret");
    await form(page).getByRole("button", { name: "Change value" }).click();
  };

  test("a change that fails after its form is gone is a notice", async ({ page }) => {
    const control = await openSecret(page);
    await control({ delay: { "POST /api/secrets": 600 }, fail: { "POST /api/secrets": { status: 400, detail: "crypto: no key" } } });
    await change(page);
    await page.goBack();
    await expect(form(page)).toHaveCount(0);
    await expect(notice(page)).toContainText("Could not change the value of SMTP_PASSWORD: crypto: no key.");
  });

  test("after no answer or a 500 it may have been done, and the list is read again", async ({ page }) => {
    const requests = watchRequests(page);
    const control = await openSecret(page);
    const list = "GET /api/secrets?environment=staging";
    await control({ fail: { "POST /api/secrets": { status: 500, detail: "Broken" } } });
    let before = requests(list);
    await change(page);
    await expect(form(page).getByRole("alert")).toHaveText("No answer came. The value of SMTP_PASSWORD may have been changed.");
    await expect.poll(() => requests(list)).toBeGreaterThan(before);
    await action(page, "Cancel").click();

    await page.route("**/api/secrets/staging/SMTP_PASSWORD", (route) => route.abort());
    before = requests(list);
    await action(page, "Delete").click();
    await action(page, "Delete secret").click();
    await expect(dialog(page).getByRole("alert")).toHaveText("No answer came. SMTP_PASSWORD may have been deleted.");
    await expect.poll(() => requests(list)).toBeGreaterThan(before);
  });

  test("an add that gets a 500 may have been done", async ({ page }) => {
    const control = await open(page, "/secrets?show=staging");
    await control({ fail: { "POST /api/secrets": { status: 502, detail: "Bad gateway" } } });
    await action(page, "Add secret").click();
    await form(page).getByRole("textbox", { name: "Name" }).fill("MAYBE");
    await form(page).getByRole("textbox", { name: "Value" }).fill("typed-secret");
    await form(page).getByRole("button", { name: "Add secret" }).click();
    await expect(form(page).getByRole("alert")).toHaveText("No answer came. MAYBE may have been added to staging.");
  });

  test("a value of a secret that is gone says so", async ({ page }) => {
    await open(page, "/secrets/staging/SMTP_PASSWORD", {
      before: { fail: { "/api/secrets/staging/SMTP_PASSWORD/reveal": { status: 404, detail: "Secret not found" } } },
    });
    await action(page, "Show").click();
    await expect(panel(page, "SMTP_PASSWORD").getByRole("alert")).toHaveText("There is no secret with this name any more.");
  });
});
