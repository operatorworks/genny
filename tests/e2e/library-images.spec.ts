import { expect, test } from "@playwright/test";
import { origin } from "../fixtureOrigin.js";
import { portraits } from "../fixtures/scene.js";

test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
test("upload once, find across pages, edit and reuse by ID", async ({
  page,
  request,
}, info) => {
  const suffix = info.project.name;
  const label = "Rooftop rehearsal " + suffix,
    updated = "Studio " + suffix;
  const files = await portraits(),
    file = { name: "one.png", mimeType: "image/png", buffer: files[0] };
  const post = async (name: string, role: string, tags?: string[]) => {
    const response = await request.post("/api/v1/assets", {
      headers: { origin },
      multipart: {
        role,
        name,
        ...(tags ? { tags: JSON.stringify(tags) } : {}),
        file: { ...file, buffer: files[1] },
      },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const person = "Performer " + suffix;
  await post(person, "character");
  let uploads = 0,
    extractions = 0,
    profiles = 0;
  page.on("request", (r) => {
    if (r.method() !== "POST") return;
    if (r.url().endsWith("/assets")) uploads++;
    if (/\/(extract|describe)$/.test(r.url())) extractions++;
    if (r.url().endsWith("/character-profiles")) profiles++;
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const open = async () => {
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await button("Uploaded images").click();
  };
  const dialog = page.getByRole("dialog");
  const card = dialog.locator("article").filter({ hasText: updated });
  const click = async (name: string) =>
    card.getByRole("button", { name, exact: true }).click();
  await page.goto("/#/library");
  await open();
  const form = page.getByRole("form", { name: "Upload image" });
  await form.getByLabel("Photo").setInputFiles(file);
  await form.getByLabel("Label").fill(label);
  const tags = form.getByLabel("Tags");
  await tags.fill("Ｎight");
  await tags.press("Enter");
  await tags.fill("Wide   shot");
  await button("Save image").click();
  await expect(dialog.getByText(label, { exact: true })).toBeVisible();
  for (let i = 0; i < 25; i++)
    await post("Other " + suffix + i, "image", ["nightfall", "wide shot"]);
  await page.reload();
  await open();
  const query = dialog.getByLabel("Search images");
  await query.fill("rehear NIG " + suffix);
  await expect(dialog.locator("article")).toHaveCount(1);
  const filters = dialog.locator('[aria-label="Filter by tags"]');
  await query.fill("");
  for (const tag of ["night", "wide shot"])
    await filters.getByRole("button", { name: tag, exact: true }).click();
  await expect(dialog.locator("article")).toHaveCount(1);
  await button("Edit image").click();
  const editor = dialog.getByRole("form", { name: "Edit image" });
  await editor.getByLabel("Label").fill(updated);
  await editor.getByRole("button", { name: "Remove night" }).click();
  await editor.getByLabel("Tags").fill("indoors");
  await editor.getByLabel("Tags").press(",");
  await button("Save changes").click();
  await expect(card).toBeVisible();
  await expect(
    filters.getByRole("button", { name: "night", exact: true }),
  ).toHaveCount(0);
  await query.fill("missing");
  await expect(dialog.getByText("No matching images.")).toBeVisible();
  await button("Clear filters").click();
  await button("Close").click();
  await page.reload();
  await page.getByRole("link", { name: "Create", exact: true }).click();
  const main = page.locator("#main-prompt");
  await main.fill("Keep this draft");
  await open();
  await query.fill("indoor " + suffix);
  await expect(card).toBeVisible();
  expect(
    await dialog.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  let lost = "";
  await page.route(
    "**/assets/*/use",
    async (route) => {
      lost = (await (await route.fetch()).json()).id;
      await route.abort();
    },
    { times: 1 },
  );
  await click("Create character");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await click("Create character");
  const character = dialog.locator('select[name="character"]');
  await expect(character).toHaveValue(lost);
  await dialog.getByLabel("Profile name").fill("Unsaved");
  page.once("dialog", (d) => d.dismiss());
  await click("Create character");
  await expect(dialog.getByLabel("Profile name")).toHaveValue("Unsaved");
  page.once("dialog", (d) => d.accept());
  await click("Create character");
  await expect(dialog.getByLabel("Profile name")).toHaveValue(updated);
  expect(profiles).toBe(0);
  await button("Save profile").click();
  await expect(
    dialog.locator("details .row").filter({ hasText: updated }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Profile name")).toHaveValue("");
  await click("Create prompt");
  const prompt = page.getByRole("combobox", {
    name: "Prompt reference",
    exact: true,
  });
  await expect(prompt).not.toHaveValue("");
  const promptId = await prompt.inputValue();
  await open();
  await click("Create prompt");
  await expect(prompt).toHaveValue(promptId);
  expect(extractions).toBe(0);
  await button("Describe").click();
  const generated = page.locator(".review").getByLabel("Generated prompt");
  await expect(generated).toHaveValue("A gold boat");
  await generated.fill("Reviewed " + suffix);
  const saved = page.waitForResponse((r) => r.url().endsWith("/review/save"));
  await button("Save to prompts").click();
  expect((await saved).ok()).toBeTruthy();
  expect(
    (await (await request.get("/api/v1/prompts")).json()).items,
  ).toContainEqual(
    expect.objectContaining({
      sourceAssetId: promptId,
      text: "Reviewed " + suffix,
    }),
  );
  await open();
  await click("Create pose");
  const photo = dialog.getByLabel("Pose photo");
  await expect(photo).not.toHaveValue("");
  const poseId = await photo.inputValue();
  await dialog.getByLabel("People").selectOption("2");
  page.once("dialog", (d) => d.dismiss());
  await page.goBack();
  await expect(page).toHaveURL(/#\/create$/);
  await expect(dialog.getByLabel("People")).toHaveValue("2");
  page.once("dialog", (d) => d.accept());
  await button("Close").click();
  await expect(main).toHaveValue("Keep this draft");
  await button("Pose").click();
  await expect(photo).toHaveValue("");
  await button("Close").click();
  await open();
  await click("Create pose");
  await expect(photo).toHaveValue(poseId);
  expect(extractions).toBe(1);
  await page.route("**/pose/extract", async (route) => {
    const joints = Array(33).fill(null);
    joints[0] = { x: 0.5, y: 0.4, confidence: 0.95 };
    await route.fulfill({
      json: {
        width: 48,
        height: 64,
        origin: {
          kind: "photo",
          assetId: poseId,
          hash: "1".repeat(64),
          detectorRevision: "fixture",
        },
        candidates: [{ id: crypto.randomUUID(), joints }],
        warnings: [],
      },
    });
  });
  await button("Extract pose").click();
  await expect(
    dialog.getByRole("group", { name: "Shot", exact: true }).locator("image"),
  ).toHaveAttribute("href", "/api/v1/assets/" + poseId + "/image");
  await button(person).click();
  await button("Use pose").click();
  await expect(button("Edit pose")).toBeVisible();
  await open();
  await click("Archive");
  await expect(card).toHaveCount(0);
  expect(uploads).toBe(1);
  expect(profiles).toBe(1);
  expect(extractions).toBe(2);
});

test("lost upload survives navigation and a late use cannot redirect the draft", async ({
  page,
}, info) => {
  const label = "Uncertain " + info.project.name;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await page.goto("/");
  await page.locator("#main-prompt").fill("Unrelated draft");
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await button("Uploaded images").click();
  const form = page.getByRole("form", { name: "Upload image" });
  await form.getByLabel("Photo").setInputFiles({
    name: "input.png",
    mimeType: "image/png",
    buffer: (await portraits())[0],
  });
  await form.getByLabel("Label").fill(label);
  await page.route("**/api/v1/assets", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    await r.fetch();
    await r.abort();
  });
  await button("Save image").click();
  const warning = dialog.getByText(/Upload unconfirmed/);
  await expect(warning).toBeVisible();
  page.once("dialog", (d) => d.dismiss());
  await page.goBack();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(form.getByLabel("Label")).toHaveValue(label);
  page.once("dialog", (d) => d.dismiss());
  await button("Close").click();
  await expect(form.getByLabel("Label")).toHaveValue(label);
  page.once("dialog", (d) => d.accept());
  await button("References").click();
  const refName = dialog.getByPlaceholder("Name", { exact: true });
  await refName.fill("Keep reference");
  page.once("dialog", (d) => d.dismiss());
  await dialog.getByRole("button", { name: "Uploaded images" }).click();
  await expect(refName).toHaveValue("Keep reference");
  await refName.clear();
  await dialog.getByRole("button", { name: "Uploaded images" }).click();
  await expect(warning).toBeVisible();
  await button("Close").click();
  await button("Uploaded images").click();
  await expect(warning).toBeVisible();
  await button("Refresh images").click();
  const card = dialog.locator("article").filter({ hasText: label });
  await expect(card).toBeVisible();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/assets/*/use", async (r) => {
    const response = await r.fetch();
    await wait;
    await r.fulfill({ response });
  });
  const pending = page.waitForRequest((r) => r.url().endsWith("/use"));
  await card.getByRole("button", { name: "Create pose" }).click();
  await pending;
  await page.goBack();
  await page.locator("#main-prompt").fill("New draft");
  const arrived = page.waitForResponse((r) => r.url().endsWith("/use"));
  release();
  await (await arrived).finished();
  await button("Pose").click();
  await expect(dialog.getByLabel("Pose photo")).toHaveValue("");
  await button("Close").click();
  await expect(page.locator("#main-prompt")).toHaveValue("New draft");
});
