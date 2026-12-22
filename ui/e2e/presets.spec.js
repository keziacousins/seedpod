import { expect, test } from "@playwright/test";
import { openApp, urlOf, watchRequests } from "./app.js";
import { expectAxeClean, expectNoNestedScroll, expectNoPageScroll, expectOneFilledButton } from "./helpers.js";

const row = (page, name) =>
  page.locator(".sp-level tbody tr").filter({ has: page.locator("b").getByText(name, { exact: true }) });
const names = (page) => page.locator(".sp-level tbody b").allTextContents();
const panel = (page, name) => page.getByRole("region", { name, exact: true });
const form = (page) => page.getByRole("dialog");
const dialog = (page) => page.getByRole("alertdialog");
const fact = (page, label) =>
  page.locator(".sp-facts > div").filter({ has: page.locator(`dt:text-is("${label}")`) }).locator("dd");
const press = (scope, name) => scope.getByRole("button", { name, exact: true }).click();
const field = (scope, label) => scope.getByLabel(label);
const notice = (page) => page.locator(".sp-note");
const service = (page, name) =>
  page.locator(".sp-table-embed tbody tr").filter({ has: page.locator("b").getByText(name, { exact: true }) });

const DEV = "Full dev stack";
const tagLabel = (name) => `Image tag of ${name} (optional)`;

/** A request body of the next request with this method. */
const sent = (page, method) =>
  page.waitForRequest((r) => r.method() === method && r.url().includes("/api/presets")).then((r) => r.postDataJSON());

async function open(page, path = "/presets", options) {
  const control = await openApp(page, path, options);
  await expect(page.locator(".sp-level tbody tr").first()).toBeAttached();
  return control;
}
async function openForm(page, action, path = "/presets/1", options) {
  const control = await open(page, path, options);
  await press(page, action);
  return control;
}

const errors = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test.describe("the list", () => {
  test("shows each preset by name, with its columns", async ({ page }) => {
    await open(page);
    for (const column of ["Preset", "Profile", "Environment", "Default branch", "Provider", "Time to live", "Uses", "Last used"]) {
      await expect(page.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
    }
    expect(await names(page)).toEqual([DEV, "Local stack", "Web preview"]);
    await expect(row(page, DEV)).toContainText("Everything, with Keycloak");
    await expect(row(page, DEV)).toContainText("8h");
    await expect(row(page, DEV)).toContainText("14");
    await expect(row(page, DEV).getByRole("link", { name: "exampleco-stack" })).toHaveAttribute("href", "/config/profiles/exampleco-stack");
    await expectNoPageScroll(page);
    await expectNoNestedScroll(page);
    await expectOneFilledButton(page);
    await expectAxeClean(page);
  });

  test("L8: filter and sort are in the URL, stay with a panel, and Back closes it", async ({ page }) => {
    await open(page, "/presets?q=stack&sort=uses&dir=desc");
    expect(await names(page)).toEqual([DEV, "Local stack"]);
    await row(page, "Local stack").getByRole("link", { name: "Local stack" }).click();
    await expect(panel(page, "Local stack")).toBeVisible();
    expect(urlOf(page)).toBe("/presets/2?q=stack&sort=uses&dir=desc");
    await page.goBack();
    await expect(panel(page, "Local stack")).toBeHidden();
    expect(urlOf(page)).toBe("/presets?q=stack&sort=uses&dir=desc");
    await page.getByRole("searchbox", { name: "Filter presets" }).fill("nothing");
    await expect(page.getByText('Nothing matches "nothing".')).toBeVisible();
  });

  test("loading, empty, failed and refused look different", async ({ page }) => {
    const control = await openApp(page, "/presets", { before: { fail: { "/api/presets": 500 } } });
    await expect(page.getByRole("alert")).toContainText("Could not load the presets: Made to fail.");
    await control({ fail: { "/api/presets": null } });
    await press(page, "Try again");
    await expect(row(page, DEV)).toBeVisible();

    await control({ fail: { "/api/presets": { status: 403, detail: "Insufficient permissions for operation: deployments:read" } } });
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("Insufficient permissions");
    await expect(page.getByText("There are no presets.")).toBeHidden();
  });

  test("says when there are none", async ({ page }) => {
    const control = await open(page);
    for (const id of ["1", "2", "3"]) {
      await page.evaluate((i) => fetch(`/api/presets/${i}`, { method: "DELETE", headers: { Authorization: `Bearer ${localStorage.auth_token}` } }), id);
    }
    await control({ stream: "drop" });
    await expect(page.getByText("There are no presets. A preset is a saved way to deploy a profile.")).toBeVisible();
  });
});

test.describe("the list at 1280", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("fits without a sideways scroll", async ({ page }) => {
    await open(page);
    const out = await page.locator(".sp-table-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(out).toBeLessThanOrEqual(0);
    await expect(row(page, DEV).locator("[title*=',']").last()).toHaveAttribute("title", /\d{4}, \d\d:\d\d/);
  });
});

test.describe("the panel", () => {
  test("has the facts and every service, after a reload too", async ({ page }) => {
    await open(page, "/presets/1");
    await page.reload();
    await expect(panel(page, DEV)).toBeVisible();
    await expect(fact(page, "Profile")).toContainText("exampleco-stack");
    await expect(fact(page, "Provider")).toHaveText("digitalocean");
    await expect(fact(page, "Environment")).toHaveText("ephemeral");
    await expect(fact(page, "Default branch")).toHaveText("main");
    await expect(fact(page, "Time to live")).toHaveText("8h");
    await expect(fact(page, "Used")).toHaveText("14 times");
    await expect(fact(page, "Last used").locator("span")).toHaveAttribute("title", /\d{4}, \d\d:\d\d/);
    await expect(page.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await expect(fact(page, "Created by")).toHaveText("sam");
    await expect(fact(page, "ID")).toContainText("1");
    await expect(service(page, "keycloak")).toContainText("Held at 26.0");
    await expect(service(page, "api")).toContainText("exampleco-api");
    await expect(service(page, "api")).toContainText("8000");
    await expect(service(page, "postgres")).toContainText("From the profile");
    await expectNoNestedScroll(page);
    await expectOneFilledButton(page);
    await expectAxeClean(page);
    await press(page, "Close panel");
    expect(urlOf(page)).toBe("/presets");
  });

  test("says when there is no such preset, or it may not be seen", async ({ page }) => {
    const control = await open(page, "/presets/nope");
    await expect(page.getByText("There is no preset with this ID.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Deploy", exact: true })).toBeHidden();
    await control({ fail: { "/api/presets/1": { status: 403, detail: "preset is for environment staging" } } });
    await page.goto("/presets/1");
    await expect(page.getByText("preset is for environment staging")).toBeVisible();
  });

  test("offers no deploy when the profile is gone", async ({ page }) => {
    await open(page, "/presets/1", {
      before: { fail: { "/api/registry/profiles": { status: 500, detail: "bad yaml" } } },
    });
    await expect(page.getByText("The services of the profile could not be read: bad yaml")).toBeVisible();
    await page.route("**/api/registry/profiles", (route) => route.fulfill({ json: { profiles: [] } }));
    await page.reload();
    await expect(page.getByText("The profile exampleco-stack is not on this server")).toBeVisible();
    await expect(page.getByRole("button", { name: "Deploy", exact: true })).toBeHidden();
  });
});

test.describe("create", () => {
  test("checks the fields, then creates and opens the preset", async ({ page }) => {
    await open(page);
    await press(page, "Create preset");
    await expect(field(form(page), "Name")).toBeFocused();
    await press(form(page), "Create preset");
    await expect(form(page).getByText("Enter a name.")).toBeVisible();
    await expect(form(page).getByText("Choose a profile.")).toBeVisible();
    await expect(field(form(page), "Name")).toBeFocused();

    await field(form(page), "Name").fill("Nightly");
    await field(form(page), "Deployment profile").selectOption("exampleco-stack");
    await field(form(page), "Time to live, in hours (optional)").fill("200");
    await press(form(page), "Create preset");
    await expect(form(page).getByText("Enter whole hours, from 1 to 168.")).toBeVisible();
    await field(form(page), "Time to live, in hours (optional)").fill("2");

    // No field for the external image, and nothing is asked of the registry until a tag field is used.
    await expect(field(form(page), tagLabel("postgres"))).toHaveCount(0);
    const requests = watchRequests(page);
    await field(form(page), tagLabel("api")).focus();
    await expect(form(page).locator("datalist option[value='1.4.0']")).toBeAttached();
    expect(requests("GET /api/registry/tags/exampleco-api?limit=50")).toBe(1);
    await field(form(page), tagLabel("api")).fill("1.4.0");
    await expect(form(page).getByText("Seedpod asks for exampleco-api:1.4.0 of your organisation on ghcr.io.")).toBeVisible();
    await expectOneFilledButton(page);
    await expectAxeClean(page);

    const body = sent(page, "POST");
    await press(form(page), "Create preset");
    expect(await body).toEqual({
      name: "Nightly",
      profile_name: "exampleco-stack",
      description: null,
      default_branch: "main",
      default_ttl_hours: 2,
      default_provider: null,
      service_overrides: { api: { tag: "1.4.0" } },
    });
    await expect(panel(page, "Nightly")).toBeVisible();
    await expect(notice(page)).toContainText("Created preset Nightly.");
    await expect(row(page, "Nightly")).toBeAttached();
    expect(urlOf(page)).toMatch(/^\/presets\/.+/);
  });

  test("keeps what was typed when the server refuses", async ({ page }) => {
    await open(page);
    await press(page, "Create preset");
    await field(form(page), "Name").fill(DEV);
    await field(form(page), "Deployment profile").selectOption("exampleco-web-2");
    await press(form(page), "Create preset");
    await expect(form(page).getByRole("alert")).toContainText(`preset named '${DEV}' already exists`);
    await expect(form(page).getByText("Another preset has this name.")).toBeVisible();
    await expect(field(form(page), "Name")).toHaveValue(DEV);
    await expect(field(form(page), "Name")).toBeFocused();
  });

  for (const status of [403, 422, 500]) {
    test(`shows a ${status} above the buttons`, async ({ page }) => {
      await open(page, "/presets", { before: { fail: { "POST /api/presets": status } } });
      await press(page, "Create preset");
      await field(form(page), "Name").fill("x");
      await field(form(page), "Deployment profile").selectOption("exampleco-web-2");
      await press(form(page), "Create preset");
      await expect(form(page).getByRole("alert")).toHaveText("Made to fail");
    });
  }

  test("K2, K3: Escape keeps a changed form, closes a clean one, and focus goes back", async ({ page }) => {
    await open(page);
    const create = page.getByRole("button", { name: "Create preset" });
    await create.click();
    await page.keyboard.press("Escape");
    await expect(form(page)).toBeHidden();
    await expect(create).toBeFocused();
    await create.click();
    await field(form(page), "Name").fill("x");
    await page.keyboard.press("Escape");
    await expect(form(page)).toBeVisible();
    await press(form(page), "Cancel");
    await expect(form(page)).toBeHidden();
  });

  test("cannot create without the profiles, and can try again", async ({ page }) => {
    const control = await open(page, "/presets", { before: { fail: { "/api/registry/profiles": 500 } } });
    await expect(page.getByText("Profiles could not be read: Made to fail")).toBeVisible();
    await press(page, "Create preset");
    await expect(form(page).getByText("so a preset cannot be created")).toBeVisible();
    await control({ fail: { "/api/registry/profiles": null } });
    await press(form(page), "Try again");
    await expect(field(form(page), "Deployment profile")).toBeVisible();
  });
});

test.describe("tags the registry cannot list", () => {
  const cases = [
    [{ status: 503, detail: "GHCR service not available -- GITHUB_TOKEN is not configured" }, "GITHUB_TOKEN is not configured. Type a tag."],
    [{ status: 502, detail: "ghcr.list_tags: auth failed (401)" }, "Tags could not be read: ghcr.list_tags: auth failed (401). Type a tag."],
    [{ status: 403, detail: "No permission" }, "Tags could not be read: No permission. Type a tag."],
  ];
  for (const [fail, text] of cases) {
    test(`says why and takes a typed tag (${fail.status || fail})`, async ({ page }) => {
      await openForm(page, "Edit", "/presets/1", { before: { fail: { "/api/registry/tags/*": fail } } });
      await field(form(page), tagLabel("api")).focus();
      await expect(form(page).getByText(text)).toBeVisible();
      await field(form(page), tagLabel("api")).fill("2.0");
      const body = sent(page, "PUT");
      await press(form(page), "Save preset");
      expect(await body).toEqual({ service_overrides: { api: { tag: "2.0" }, keycloak: { tag: "26.0" } } });
    });
  }

  test("says when there are none, and waits for a slow one", async ({ page }) => {
    await openForm(page, "Edit", "/presets/1", { before: { delay: { "/api/registry/tags/exampleco-web": 1500 } } });
    await field(form(page), tagLabel("web")).focus();
    await expect(form(page).getByText("Reading tags.")).toBeVisible();
    await field(form(page), tagLabel("worker")).focus();
    await expect(form(page).getByText("The registry lists no tags for this. Type a tag.")).toBeVisible();
  });
});

test.describe("edit", () => {
  test("sends only what changed, and clears with empty values", async ({ page }) => {
    await openForm(page, "Edit");
    await expect(field(form(page), "Name")).toHaveValue(DEV);
    await expect(field(form(page), "Provider")).toHaveValue("digitalocean");
    await field(form(page), "Description (optional)").fill("");
    await field(form(page), "Default branch (optional)").fill("");
    await field(form(page), "Time to live, in hours (optional)").fill("");
    await field(form(page), "Provider").selectOption("");
    await field(form(page), tagLabel("keycloak")).fill("");
    const body = sent(page, "PUT");
    await press(form(page), "Save preset");
    expect(await body).toEqual({
      description: "",
      default_branch: "",
      default_ttl_hours: 0,
      default_provider: "",
      service_overrides: {},
    });
    await expect(notice(page)).toContainText(`Saved preset ${DEV}.`);
    await expect(fact(page, "Default branch")).toHaveText("main (default)");
    await expect(fact(page, "Time to live")).toHaveText("24h (default)");
    await expect(fact(page, "Provider")).toHaveText("digitalocean (from the profile)");
    await expect(service(page, "keycloak")).toContainText("From the branch");
  });

  test("another profile: says which tags go, and keeps them for the way back", async ({ page }) => {
    await openForm(page, "Edit");
    await field(form(page), tagLabel("api")).fill("9.9");
    await field(form(page), "Deployment profile").selectOption("exampleco-web-2");
    await expect(form(page).getByRole("status")).toContainText("no service for keycloak (26.0) and api (9.9)");
    await expect(field(form(page), tagLabel("api"))).toHaveCount(0);
    await field(form(page), "Deployment profile").selectOption("exampleco-stack");
    await expect(field(form(page), tagLabel("api"))).toHaveValue("9.9");
    await field(form(page), "Deployment profile").selectOption("exampleco-web-2");
    const body = sent(page, "PUT");
    await press(form(page), "Save preset");
    expect(await body).toEqual({ profile_name: "exampleco-web-2", service_overrides: {} });
  });

  test("renames, warns about the old cluster, and refuses a taken name", async ({ page }) => {
    await openForm(page, "Edit");
    await field(form(page), "Name").fill("Local stack");
    await expect(form(page).getByText("does not reuse a cluster made under the old one")).toBeVisible();
    await press(form(page), "Save preset");
    await expect(form(page).getByText("Another preset has this name.")).toBeVisible();
    await field(form(page), "Name").fill("Dev stack");
    await press(form(page), "Save preset");
    await expect(panel(page, "Dev stack")).toBeVisible();
    await expect(row(page, "Dev stack")).toBeAttached();
  });

  test("closes without sending when nothing changed", async ({ page }) => {
    await openForm(page, "Edit");
    const requests = watchRequests(page);
    await press(form(page), "Save preset");
    await expect(form(page)).toBeHidden();
    expect(requests("PUT /api/presets/1")).toBe(0);
  });

  test("keeps the tags when the profiles cannot be read", async ({ page }) => {
    await openForm(page, "Edit", "/presets/1", { before: { fail: { "/api/registry/profiles": 500 } } });
    await expect(field(form(page), "Deployment profile")).toBeDisabled();
    await field(form(page), "Name").fill("Other");
    const body = sent(page, "PUT");
    await press(form(page), "Save preset");
    expect(await body).toEqual({ name: "Other" });
  });

  test("shows a refusal and stays", async ({ page }) => {
    await openForm(page, "Edit", "/presets/1", { before: { fail: { "PUT /api/presets/*": { status: 403, detail: "No permission" } } } });
    await field(form(page), "Name").fill("Other");
    await press(form(page), "Save preset");
    await expect(form(page).getByRole("alert")).toHaveText("No permission");
    await expect(field(form(page), "Name")).toHaveValue("Other");
  });
});

test.describe("left while saving", () => {
  test("a change is a notice and moves nobody", async ({ page }) => {
    await open(page, "/presets");
    await row(page, DEV).getByRole("link", { name: DEV }).click();
    let release;
    const held = new Promise((done) => (release = done));
    await page.route("**/api/presets/1", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await held;
      return route.fulfill({ status: 500, json: { detail: "Made to fail" } });
    });
    await press(page, "Edit");
    await field(form(page), "Name").fill("Other");
    await press(form(page), "Save preset");
    await page.goBack();
    await expect(form(page)).toBeHidden();
    release();
    await expect(notice(page)).toContainText("Preset Other may not have been saved: Made to fail");
    expect(urlOf(page)).toBe("/presets");
  });

  test("a new preset is a notice and is not opened", async ({ page }) => {
    await open(page, "/presets");
    let release;
    const held = new Promise((done) => (release = done));
    await page.route("**/api/presets", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await held;
      await route.fulfill({ status: 201, json: { id: "9", name: "Late" } });
    });
    await press(page, "Create preset");
    await field(form(page), "Name").fill("Late");
    await field(form(page), "Deployment profile").selectOption("exampleco-web-2");
    await press(form(page), "Create preset");
    // Another section, without a load of the page.
    await page.evaluate(() => document.querySelector('a[href="/keys"]').click());
    await expect(form(page)).toBeHidden();
    release();
    await expect(notice(page)).toContainText("Created preset Late.");
    expect(urlOf(page)).toBe("/keys");
  });
});

test.describe("delete", () => {
  test("wraps a long name without spaces", async ({ page }) => {
    await openForm(page, "Edit");
    await field(form(page), "Name").fill("n".repeat(100));
    await press(form(page), "Save preset");
    await press(page, "Delete");
    const out = await dialog(page).evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(out).toBeLessThanOrEqual(0);
  });

  test("asks, says what stays, and returns to the list", async ({ page }) => {
    await openForm(page, "Delete");
    await expect(dialog(page)).toContainText(`Delete ${DEV}?`);
    await expect(dialog(page)).toContainText("Its clusters and deployments stay, and a running cluster keeps running until its time ends.");
    await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeFocused();
    await expectOneFilledButton(page);
    await expectAxeClean(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Delete", exact: true })).toBeFocused();
    await press(page, "Delete");
    await press(dialog(page), "Delete preset");
    await expect(notice(page)).toContainText(`Deleted preset ${DEV}.`);
    await expect(row(page, DEV)).toHaveCount(0);
    expect(urlOf(page)).toBe("/presets");
  });

  for (const status of [403, 404, 500]) {
    test(`shows a ${status} and stays`, async ({ page }) => {
      await openForm(page, "Delete", "/presets/1", { before: { fail: { "DELETE /api/presets/*": status } } });
      await press(dialog(page), "Delete preset");
      await expect(dialog(page).getByRole("alert")).toHaveText("Made to fail");
      expect(urlOf(page)).toBe("/presets/1");
    });
  }
});

test.describe("deploy", () => {
  const change = (slug, more) => ({ change: { clusters: { [slug]: { repository: `preset:${DEV}`, branch: "main", ...more } } } });

  test("to a new cluster: says the cost, sends the fields, and opens the deployment", async ({ page }) => {
    await openForm(page, "Deploy");
    await expect(form(page)).toContainText("Seedpod creates a new cluster. It can cost money");
    await expect(form(page)).toContainText("If an image cannot be found, nothing is created.");
    await expect(form(page)).toContainText("This preset holds keycloak at 26.0.");
    await expect(form(page)).toContainText("Held tags are not checked.");
    await expect(field(form(page), "Branch")).toHaveValue("main");
    await expect(field(form(page), "Time to live, in hours")).toHaveValue("8");
    await expect(field(form(page), "Provider")).toContainText("digitalocean (from the preset)");
    await expectOneFilledButton(page);
    await expectAxeClean(page);
    await field(form(page), "Time to live, in hours").fill("");
    await press(form(page), "Deploy");
    await expect(form(page).getByText("Enter whole hours, from 1 to 168.")).toBeVisible();
    await field(form(page), "Time to live, in hours").fill("3");
    await field(form(page), "Provider").selectOption("tart");

    const body = sent(page, "POST");
    await press(form(page), "Deploy");
    expect(await body).toEqual({ branch: "main", provider_override: "tart", ttl_hours: 3, data_initialization: null });
    await expect(page).toHaveURL(/\/deployments\/[0-9a-f-]{36}$/);
    await expect(panel(page, (await page.url()).split("/").pop().replace(/-/g, "").slice(0, 8))).toContainText("Pending");
  });

  test("to the running cluster of the preset: says what it replaces, and keeps its provider and time", async ({ page }) => {
    await openForm(page, "Deploy", "/presets/1", { before: change("dev-stack") });
    await expect(form(page)).toContainText("This deploys to dev-stack, which is running for branch main. It replaces what runs there");
    await expect(field(form(page), "Provider")).toBeDisabled();
    await expect(field(form(page), "Time to live, in hours")).toBeDisabled();
    // Another branch has no cluster.
    await form(page).getByRole("textbox", { name: "Branch", exact: true }).fill("dev");
    await expect(form(page)).toContainText("Seedpod creates a new cluster.");
    await form(page).getByRole("textbox", { name: "Branch", exact: true }).fill("main");
    const body = sent(page, "POST");
    await press(form(page), "Deploy");
    expect(await body).toEqual({ branch: "main", provider_override: null, ttl_hours: null, data_initialization: null });
  });

  test("is not offered while a run has the cluster", async ({ page }) => {
    await openForm(page, "Deploy", "/presets/1", { before: change("staging", { environment: "ephemeral" }) });
    await expect(form(page)).toContainText("Deployment a8d41f07 is being deployed on this cluster. A second one would not start.");
    await expect(form(page).getByRole("button", { name: "Deploy", exact: true })).toBeDisabled();
  });

  test("warns when a cluster is still being created, and when none can be checked", async ({ page }) => {
    const control = await openForm(page, "Deploy", "/presets/1", { before: change("orders-preview") });
    await expect(form(page)).toContainText("orders-preview is still being created for this branch and is not used");
    await press(form(page), "Cancel");
    await control({ fail: { "/api/clusters": { status: 403, detail: "No permission: clusters:read" } } });
    await press(page, "Deploy");
    await expect(form(page)).toContainText("could not check for a running cluster: No permission: clusters:read.");
    await expect(form(page).getByRole("button", { name: "Deploy", exact: true })).toBeEnabled();
  });

  test("with a snapshot, and fewer of its databases", async ({ page }) => {
    await openForm(page, "Deploy");
    await field(form(page), "Start with data from a snapshot").check();
    await press(form(page), "Deploy");
    await expect(form(page).getByText("Choose a snapshot.")).toBeVisible();
    await field(form(page), "Which snapshot").selectOption("s1");
    await field(form(page), "keycloak").uncheck();
    await field(form(page), "postgres").uncheck();
    await press(form(page), "Deploy");
    await expect(form(page).getByText("Choose at least one database.")).toBeVisible();
    await field(form(page), "postgres").check();
    await expectAxeClean(page);
    const body = sent(page, "POST");
    await press(form(page), "Deploy");
    expect((await body).data_initialization).toEqual({ restore_from_snapshot: "s1", services: ["postgres"] });
  });

  test("with the latest snapshot, also when the list cannot be read", async ({ page }) => {
    await openForm(page, "Deploy", "/presets/1", { before: { fail: { "/api/snapshots": { status: 403, detail: "No permission" } } } });
    await field(form(page), "Start with data from a snapshot").check();
    await expect(form(page).getByText("Snapshots could not be read: No permission")).toBeVisible();
    await field(form(page), "The latest one that matches").check();
    await field(form(page), "Branch of the snapshot (optional)").fill("release");
    const body = sent(page, "POST");
    await press(form(page), "Deploy");
    expect((await body).data_initialization).toEqual({ restore_from_latest: { branch: "release", max_age_days: 7 } });
  });

  test("opens a rejected deployment, and stays when nothing was made", async ({ page }) => {
    await open(page, "/presets/1");
    let answer = { status: "manifest_resolution_failed", deployment_id: "x", cluster_id: null, message: "no image for api" };
    await page.route("**/api/presets/1/deploy", (route) => route.fulfill({ json: answer }));
    await press(page, "Deploy");
    await press(form(page), "Deploy");
    await expect(form(page).getByRole("alert")).toContainText("Nothing was made. no image for api.");
    answer = { ...answer, deployment_id: "e91a5c3d", cluster_id: "c7e1f0a2" };
    await press(form(page), "Deploy");
    await expect(page).toHaveURL(/\/deployments\/e91a5c3d$/);
  });

  for (const status of [400, 403, 404, 422]) {
    test(`shows a ${status} and keeps what was typed`, async ({ page }) => {
      await openForm(page, "Deploy", "/presets/1", { before: { fail: { "POST /api/presets/*": status } } });
      await field(form(page), "Branch").fill("feat/x");
      await press(form(page), "Deploy");
      await expect(form(page).getByRole("alert")).toHaveText("Made to fail");
      await expect(field(form(page), "Branch")).toHaveValue("feat/x");
    });
  }

  for (const [what, respond] of [
    ["a 500", (route) => route.fulfill({ status: 500, json: { detail: "Made to fail" } })],
    ["no answer", (route) => route.abort()],
  ]) {
    test(`after ${what}, says it may have started and reads the clusters and runs again`, async ({ page }) => {
      await open(page, "/presets/1", { before: change("dev-stack") });
      await page.route("**/api/presets/1/deploy", respond);
      await press(page, "Deploy");
      await expect(form(page)).toContainText("This deploys to dev-stack");
      const requests = watchRequests(page);
      await form(page).getByRole("textbox", { name: "Branch", exact: true }).fill("main");
      await press(form(page), "Deploy");
      await expect(form(page).getByRole("alert")).toContainText(
        "Seedpod may have started it. Look in Deployments and Fleet before you try again.",
      );
      await expect.poll(() => requests("GET /api/clusters")).toBeGreaterThan(0);
      await expect.poll(() => requests("GET /api/workflows")).toBeGreaterThan(0);
    });
  }

  for (const [what, answer, text] of [
    ["a success", { status: 200, json: { status: "queued", deployment_id: "d1", cluster_id: "c1" } }, `Started a deployment of ${DEV}.`],
    ["a failure", { status: 403, json: { detail: "No permission" } }, `Deploy of ${DEV}: No permission`],
  ]) {
    test(`left while sending, ${what} is a notice and moves nobody`, async ({ page }) => {
      await open(page, "/presets");
      await row(page, DEV).getByRole("link", { name: DEV }).click();
      let release;
      const held = new Promise((done) => (release = done));
      await page.route("**/api/presets/1/deploy", async (route) => {
        await held;
        await route.fulfill(answer);
      });
      await press(page, "Deploy");
      await press(form(page), "Deploy");
      await expect(form(page).getByRole("button", { name: "Deploying" })).toBeVisible();
      await page.goBack();
      await expect(form(page)).toBeHidden();
      release();
      await expect(notice(page)).toContainText(text);
      expect(urlOf(page)).toBe("/presets");
    });
  }

  test("asks for a tick before a restore overwrites a running cluster, and unticks it for another", async ({ page }) => {
    await openForm(page, "Deploy", "/presets/1", { before: change("dev-stack") });
    await field(form(page), "Start with data from a snapshot").check();
    await field(form(page), "The latest one that matches").check();
    await press(form(page), "Deploy");
    await expect(form(page).getByText("Tick this to deploy with the data.")).toBeVisible();
    await field(form(page), "Replace the data in dev-stack").check();
    await form(page).getByRole("textbox", { name: "Branch", exact: true }).fill("dev");
    await expect(field(form(page), /^Replace the data/)).toHaveCount(0);
    await form(page).getByRole("textbox", { name: "Branch", exact: true }).fill("main");
    await expect(field(form(page), "Replace the data in dev-stack")).not.toBeChecked();
    await field(form(page), "Replace the data in dev-stack").check();
    await expectAxeClean(page);
    const body = sent(page, "POST");
    await press(form(page), "Deploy");
    expect((await body).data_initialization).toEqual({ restore_from_latest: { branch: null, max_age_days: 7 } });
  });

  test("asks for the tick also when the clusters cannot be read", async ({ page }) => {
    await openForm(page, "Deploy", "/presets/1", { before: { fail: { "/api/clusters": 500 } } });
    await field(form(page), "Start with data from a snapshot").check();
    await expect(field(form(page), "Replace the data in a cluster that is running")).toBeVisible();
    await expect(form(page)).toContainText("If this deploys to a running cluster: Tables that are in the snapshot");
  });

  test("does not choose a database that needs a restore command, and then names the others", async ({ page }) => {
    const databases = ["postgres", "cache"].map((name) => ({
      service_name: name,
      persistence_type: name === "cache" ? "redis" : name,
      size_bytes: 1024,
    }));
    await page.route("**/api/snapshots", (route) =>
      route.fulfill({ json: { snapshots: [{ id: "r1", name: "mixed", branch: "main", total_size_bytes: 2048, services: databases }] } }),
    );
    await openForm(page, "Deploy");
    await field(form(page), "Start with data from a snapshot").check();
    await field(form(page), "Which snapshot").selectOption("r1");
    await expect(form(page)).toContainText("Needs a restore command in the profile");
    await expect(field(form(page), "cache")).not.toBeChecked();
    const body = sent(page, "POST");
    await press(form(page), "Deploy");
    expect((await body).data_initialization).toEqual({ restore_from_snapshot: "r1", services: ["postgres"] });
  });

  test("shows an error for a time that is not a number", async ({ page }) => {
    await openForm(page, "Deploy");
    await field(form(page), "Time to live, in hours").fill("1e");
    await press(form(page), "Deploy");
    await expect(form(page).getByText("Enter whole hours, from 1 to 168.")).toBeVisible();
    await press(form(page), "Cancel");
    await press(page, "Edit");
    await field(form(page), "Time to live, in hours (optional)").fill("1e");
    const requests = watchRequests(page);
    await press(form(page), "Save preset");
    await expect(form(page).getByText("Enter whole hours, from 1 to 168.")).toBeVisible();
    expect(requests("PUT /api/presets/1")).toBe(0);
  });

  test("asks for a provider when the preset and the profile have none", async ({ page }) => {
    await page.route("**/api/registry/profiles", async (route) => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { profiles: answer.profiles.map((p) => ({ ...p, provider: "unknown" })) } });
    });
    await openForm(page, "Edit");
    await field(form(page), "Provider").selectOption("");
    await press(form(page), "Save preset");
    await expect(fact(page, "Provider")).toHaveText("Chosen at deploy");
    await press(page, "Deploy");
    await press(form(page), "Deploy");
    await expect(form(page).getByText("Choose a provider. The profile has none.")).toBeVisible();
  });
});

test.describe("narrow", () => {
  test.use({ viewport: { width: 901, height: 800 } });

  test("L9: the panel and the forms are all within reach", async ({ page }) => {
    await open(page, "/presets/1");
    await expectNoPageScroll(page);
    await press(page, "Edit");
    await expect(form(page).getByRole("button", { name: "Save preset" })).toBeInViewport();
    await press(form(page), "Cancel");
    await press(page, "Deploy");
    await expect(form(page).getByRole("button", { name: "Deploy", exact: true })).toBeInViewport();
    await expectNoPageScroll(page);
  });
});
