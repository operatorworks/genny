import { test, expect, type Page, type TestInfo } from "@playwright/test";
import sharp from "sharp";
import { Batch } from "@genny/contracts";
import { origin } from "../fixtureOrigin.js";
import { stylePresets } from "../../apps/web/src/stylePresets.js";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const click = (p: Page, name: string) => button(p, name).click();
const style = (p: Page) => p.locator(".style-row");
const description = (p: Page) => p.getByLabel("Style description");
const headers = { origin };
async function inspect(page: Page, info: TestInfo, name: string) {
  expect(
    await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll("aside,dialog,.review,.style-row"),
      ].every((el) => el.scrollWidth <= el.clientWidth + 1),
    ),
  ).toBe(true);
  if (process.env.GENNY_SHOTS)
    await page.screenshot({
      path:
        process.env.GENNY_SHOTS + "/" + info.project.name + "-" + name + ".png",
    });
}
async function file(name: string) {
  return {
    name,
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 64, height: 48, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer(),
  };
}
async function upload(page: Page, name: string) {
  await page.getByLabel("Upload image").setInputFiles(await file(name));
  await expect(page.locator(".drop img")).toHaveAttribute("alt", name);
}
async function extract(page: Page, name: string) {
  await page.goto("/");
  await click(page, "Extract from image");
  await upload(page, name);
  await click(page, "Extract style");
  await expect(description(page)).toHaveValue("Watercolor washes", {
    timeout: 15000,
  });
}
test("empty library, keyboard, preview, frozen result and branches", async ({
  page,
}, info) => {
  await page.route("**/api/v1/prompts", (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ json: { items: [] } })
      : r.continue(),
  );
  await page.goto("/");
  const prompt = page.locator("#main-prompt");
  for (const s of stylePresets.slice(0, 4))
    await expect(button(page, s.name)).toBeVisible();
  await expect(button(page, "Extract from image")).toBeVisible();
  await inspect(page, info, "empty");
  await button(page, "All styles").press("Enter");
  await expect(page.locator(".style-choice")).toHaveCount(12);
  await inspect(page, info, "catalog");
  await page.keyboard.press("Escape");
  await expect(button(page, "All styles")).toBeFocused();
  await prompt.fill("Lighthouse");
  for (const i of [0, 3, 1, 2]) {
    const s = stylePresets[i];
    await click(page, s.name);
    await expect(button(page, s.name)).toHaveAttribute("aria-pressed", "true");
    await expect(prompt).toHaveValue("Lighthouse");
    await inspect(page, info, "featured" + i);
  }
  await page.getByText("More", { exact: true }).click();
  await click(page, "Preview prompts");
  await expect(page.locator(".prompt-preview")).toContainText("hatching");
  await click(page, "Clear style");
  await expect(page.locator(".prompt-preview")).toHaveCount(0);
  await click(page, "Preview prompts");
  await expect(page.locator(".prompt-preview")).toContainText("Lighthouse");
  await expect(page.locator(".prompt-preview")).not.toContainText(
    "Artistic style:",
  );
  await click(page, stylePresets[1].name);
  const post = page.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await click(page, "Generate 4");
  const batch = Batch.parse(await (await post).json());
  expect(batch.snapshot.draft.style).toEqual(stylePresets[1]);
  await expect(page.locator(".photo")).toHaveCount(4, { timeout: 15000 });
  const search = page.getByPlaceholder("Search prompts");
  const result = page.getByRole("button", {
    name: "Batch " + batch.id.slice(0, 8) + " · result 1",
    exact: true,
  });
  for (const query of ["Magic", "brushstrokes"]) {
    await search.fill(query);
    await expect(result).toBeVisible();
  }
  await search.fill("no such technique");
  await expect(result).toHaveCount(0);
  await search.clear();
  await click(page, "Result options");
  await expect(page.locator(".batch-prompt")).toContainText("brushstrokes");
  await click(page, "Use without main prompt");
  await expect(prompt).toHaveValue("");
  await expect(style(page)).toContainText("brushstrokes");
  for (const action of ["Edit as draft", "Vary 4", "↻ Reroll 4"]) {
    await options(page, action);
    await expect(style(page)).toContainText("brushstrokes");
  }
  await expect(button(page, "Clear style")).toHaveCount(0);
});

async function options(page: Page, action: string) {
  await click(page, "Result options");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: action, exact: true })
    .click();
}

test("each photo edit sends only the style chosen for that edit", async ({
  page,
}) => {
  await page.goto("/");
  const prompt = page.locator("#main-prompt");
  await prompt.fill("Lighthouse");
  await click(page, stylePresets[1].name);
  await page.getByText("More", { exact: true }).click();
  async function generate(label: string) {
    const response = page.waitForResponse(
      (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
    );
    await click(page, label);
    const { id } = Batch.parse(await (await response).json());
    await expect
      .poll(async () => (await getBatch(id)).status, { timeout: 15000 })
      .toBe("complete");
    const saved = await getBatch(id);
    await expect(page.locator(".photo").first()).toHaveAttribute(
      "src",
      new RegExp(saved.slots[0].outputId!),
    );
    return saved;
  }
  function expectStyle(text: string, selected?: string) {
    expect(
      text.split("\n").filter((line) => line.startsWith("Artistic style:")),
    ).toEqual(selected ? ["Artistic style: " + selected] : []);
  }
  async function getBatch(id: string) {
    const response = await page.request.get("/api/v1/batches/" + id);
    return Batch.parse(await response.json());
  }
  async function startEdit(parent: string, instruction: string) {
    await click(page, "Edit");
    await expect(style(page)).toContainText("None");
    await expect(page.locator(".chip img").first()).toHaveAttribute(
      "src",
      new RegExp(parent),
    );
    await expect(prompt).toHaveValue("Lighthouse");
    const field = page.getByLabel("Change instruction");
    await expect(field).toHaveValue("");
    await expect(button(page, "Generate edit (1)")).toBeDisabled();
    await field.fill(instruction);
  }
  async function preview(selected?: string) {
    await click(page, "Preview prompts");
    const text = await page.locator(".prompt-preview p").innerText();
    expectStyle(text, selected);
  }
  async function submit(parent: string, selected?: string) {
    const saved = await generate("Generate edit (1)");
    expect(saved.parentOutputId).toBe(parent);
    expect(saved.snapshot.draft.style?.text).toBe(selected);
    expectStyle(saved.slots[0].attempts[0].effectivePrompt, selected);
    return saved.slots[0].outputId!;
  }
  const original = await generate("Generate 4");
  let parent = original.slots[0].outputId!;
  await startEdit(parent, "Add a boat");
  await preview();
  parent = await submit(parent);
  await startEdit(parent, "Make the boat red");
  await preview();
  for (const preset of [stylePresets[1], stylePresets[0]]) {
    await click(page, preset.name);
    await preview(preset.text);
  }
  await click(page, "Clear style");
  await preview();
  parent = await submit(parent);
  await click(page, "Back");
  await expect(style(page)).toContainText("brushstrokes");
  await options(page, "Edit as draft");
  await expect(style(page)).toContainText("None");
  await startEdit(parent, "Add a sail");
  await click(page, stylePresets[1].name);
  parent = await submit(parent, stylePresets[1].text);
  await startEdit(parent, "Make the sail blue");
});
test("custom save, edit, reselect and archive keep the draft independent", async ({
  page,
}, info) => {
  const name = "Wash " + info.project.name;
  await page.goto("/");
  await click(page, "All styles");
  await click(page, "Custom");
  await expect(button(page, "Apply style")).toBeDisabled();
  await page.getByLabel("Style name").fill(name);
  await description(page).fill("Blue wash");
  await inspect(page, info, "custom");
  await click(page, "Save as new");
  await expect(page.locator("dialog").getByRole("status")).toContainText(
    "Saved to My styles",
  );
  await expect(style(page)).toContainText("None");
  await click(page, "Apply style");
  await click(page, "Change");
  await click(page, "My styles");
  const card = page.locator(".style-grid article").filter({ hasText: name });
  await card.getByText("Edit prompt").click();
  await page.getByLabel("Prompt text").fill("Red wash");
  await click(page, "Presets");
  await click(page, "My styles");
  await expect(page.getByLabel("Prompt text")).toHaveValue("Red wash");
  await click(page, "Save changes");
  await expect(card).toContainText("Red wash");
  await expect(style(page)).toContainText("Blue wash");
  await card.locator(".style-choice").click();
  await click(page, "Change");
  await click(page, "My styles");
  await card.getByText("Archive").click();
  await expect(card).toHaveCount(0);
  await click(page, "Close");
  await expect(style(page)).toContainText("Red wash");
});
test("lost review and linked save receipts, source switch and Activity", async ({
  page,
}, info) => {
  const name = "Receipt-" + info.project.name + ".png";
  await extract(page, name);
  await inspect(page, info, "review");
  const source = page.getByRole("combobox", { name: "Prompt reference" });
  const id = await source.inputValue();
  await source.selectOption("");
  await expect(description(page)).toHaveCount(0);
  await source.selectOption(id);
  await click(page, "Extract style");
  await description(page).fill("  Fine strokes  ");
  await page.route("**/review", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await click(page, "Save review");
  await expect(button(page, "Apply style")).toBeEnabled();
  await expect(description(page)).toHaveValue("Fine strokes");
  const saves: string[] = [];
  let savedId = "";
  await page.route("**/review/save", async (r) => {
    saves.push(
      r.request().headers()["idempotency-key"] + r.request().postData(),
    );
    if (saves.length < 3) {
      savedId = (await (await r.fetch()).json()).id;
      await r.abort();
    } else await r.continue();
  });
  await click(page, "Save to My styles");
  await expect(button(page, "Apply style")).toBeDisabled();
  await expect(button(page, "Retry save")).toBeEnabled();
  expect(
    (
      await page.request.patch("/api/v1/prompts/" + savedId, {
        headers,
        data: {
          name,
          expectedName: name,
          text: "Later library edit",
          expectedText: "Fine strokes",
        },
      })
    ).ok(),
  ).toBe(true);
  await click(page, "Retry save");
  await expect(button(page, "Apply style")).toBeEnabled();
  await expect(description(page)).toHaveValue("Fine strokes");
  expect(saves).toHaveLength(3);
  expect(new Set(saves).size).toBe(1);
  await click(page, "Close");
  await page.getByRole("link", { name: "Library" }).click();
  await page.getByRole("button", { name: /Activity/ }).click();
  const row = page
    .locator(".job")
    .filter({ hasText: name })
    .filter({ hasText: "Saved to My styles" })
    .first();
  await row.getByText("Saved to My styles").click();
  await expect(
    page.locator(".style-choice").filter({ hasText: name }),
  ).toContainText("Later library edit");
  await expect(
    page.locator(".style-choice").filter({ hasText: name }),
  ).toHaveCount(1);
  await click(page, "Close");
  await page.getByRole("button", { name: /Activity/ }).click();
  await row.getByText("View description").click();
  await expect(page).toHaveURL(/library/);
  await click(page, "Apply style");
  await expect(style(page)).toContainText("Fine strokes");
});
test("offline vision, request recovery and retry successor stay in extraction", async ({
  page,
  request,
}, info) => {
  await page.route(
    "**/vision",
    (r) => r.fulfill({ json: { available: false } }),
    { times: 1 },
  );
  await page.goto("/");
  await click(page, "Extract from image");
  await expect(page.getByText(/Vision unavailable/)).toBeVisible();
  await expect(button(page, "Extract style")).toBeDisabled();
  await click(page, "Check again");
  await upload(page, "Retry-" + info.project.name + ".png");
  const keys: string[] = [];
  await page.route("**/assets/*/describe", async (r) => {
    keys.push(r.request().headers()["idempotency-key"]);
    if (keys.length < 3) {
      await r.fetch();
      await r.abort();
    } else await r.continue();
  });
  await request.post("/fixture/pause", { headers });
  try {
    await click(page, "Extract style");
    await click(page, "Retry description request");
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    await click(page, "Cancel");
    await click(page, "Retry");
    await expect(page.locator(".review")).toContainText("queued");
  } finally {
    await request.post("/fixture/resume", { headers });
  }
  await expect(description(page)).toHaveValue("Watercolor washes", {
    timeout: 15000,
  });
  await expect(page.getByLabel("Describe as")).toHaveCount(0);
});
test("competing review keeps local edits and a late save cannot apply to New", async ({
  page,
}, info) => {
  await extract(page, "Race-" + info.project.name + ".png");
  await description(page).fill("Local technique");
  await page.route(
    "**/review",
    async (r) => {
      await r.fetch({
        postData: {
          ...r.request().postDataJSON(),
          text: "Competing technique",
        },
      });
      await r.abort();
    },
    { times: 1 },
  );
  await click(page, "Save review");
  await expect(
    page.getByText("Competing technique", { exact: true }),
  ).toBeVisible();
  await expect(description(page)).toHaveValue("Local technique");
  await expect(button(page, "Apply style")).toBeDisabled();
  await click(page, "Keep local edits against this revision");
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/review", async (r) => {
    const response = await r.fetch();
    await held;
    await r.fulfill({ response });
  });
  const started = page.waitForRequest("**/review");
  await click(page, "Save review");
  await started;
  await click(page, "Close");
  await click(page, "New +");
  const done = page.waitForResponse("**/review");
  release();
  await done;
  await expect(style(page)).toContainText("None");
  await click(page, "Extract from image");
  await expect(description(page)).toHaveValue("Local technique");
  await click(page, "Apply style");
  await expect(style(page)).toContainText("Local technique");
});
test("unconfirmed custom creation needs manual selection even with duplicate names", async ({
  page,
  request,
}, info) => {
  const data = {
    name: "Repeated " + info.project.name,
    text: "Fine lines",
    role: "style",
  };
  await request.post("/api/v1/prompts", { headers, data });
  await page.goto("/");
  await click(page, "All styles");
  await click(page, "Custom");
  await page.getByLabel("Style name").fill(data.name);
  await description(page).fill(data.text);
  let posts = 0;
  await page.route("**/prompts", async (r) => {
    if (r.request().method() === "GET") return r.continue();
    posts++;
    await r.abort();
  });
  await click(page, "Save as new");
  await expect(page.getByText(/Save unconfirmed/)).toBeVisible();
  page.once("dialog", (d) => d.dismiss());
  await click(page, "Save as new");
  expect(posts).toBe(1);
  await click(page, "My styles");
  await expect(page.getByText("Possible match", { exact: true })).toHaveCount(
    1,
  );
  await request.post("/api/v1/prompts", { headers, data });
  await click(page, "Refresh library");
  await expect(page.getByText("Possible match", { exact: true })).toHaveCount(
    2,
  );
  await expect(style(page)).toContainText("None");
  await page
    .locator("article")
    .filter({ hasText: "Possible match" })
    .last()
    .locator(".style-choice")
    .click();
  await expect(style(page)).toContainText(data.text);
});
test("ambiguous upload offers thumbnails and acknowledged records survive refresh failure", async ({
  page,
}, info) => {
  const name = "Upload-" + info.project.name + ".png";
  await page.goto("/");
  await click(page, "Extract from image");
  await page.route("**/assets", async (r) => {
    if (r.request().method() === "POST") {
      await r.fetch();
      await r.abort();
    } else await r.continue();
  });
  await page.getByLabel("Upload image").setInputFiles(await file(name));
  await expect(page.getByText(/Upload unconfirmed/)).toBeVisible();
  await expect(button(page, "Extract style")).toBeDisabled();
  await page.locator("button").filter({ hasText: name }).first().click();
  await expect(button(page, "Extract style")).toBeEnabled();
  await page.unroute("**/assets");
  await page.route("**/assets", (r) =>
    r.request().method() === "GET" ? r.abort() : r.continue(),
  );
  page.once("dialog", (d) => d.accept());
  await upload(page, "Second-" + name);
  await expect(page.getByText(/Upload saved/)).toBeVisible();
  await page
    .getByRole("combobox", { name: "Prompt reference" })
    .selectOption("");
  await expect(page.getByText(/Upload saved/)).toHaveCount(0);
  await click(page, "Custom");
  await description(page).fill("Pen and ink " + name);
  await click(page, "Save as new");
  await expect(
    page.getByText(/Saved to My styles. Library refresh failed/),
  ).toBeVisible();
  await click(page, "My styles");
  await expect(
    page.locator(".style-choice").filter({ hasText: name }),
  ).toHaveCount(1);
});
test("pose replacement requires consent for style alone", async ({
  page,
  request,
}, info) => {
  const name = "Pose " + info.project.name;
  await request.post("/api/v1/assets", {
    headers,
    multipart: { role: "character", name, file: await file(name + ".png") },
  });
  await page.goto("/");
  await click(page, "HD anime");
  await click(page, "Pose");
  await click(page, name);
  page.once("dialog", (d) => d.dismiss());
  await click(page, "Use pose");
  await expect(style(page)).toContainText("HD anime");
  page.once("dialog", (d) => d.accept());
  await click(page, "Use pose");
  await expect(style(page)).toHaveCount(0);
  page.once("dialog", (d) => d.accept());
  await click(page, "Remove pose");
  await expect(style(page)).toContainText("None");
});
test("an archived source can be copied without linking or applying it", async ({
  page,
  request,
}, info) => {
  const name = "Archived-" + info.project.name + ".png";
  await extract(page, name);
  const id = await page
    .getByRole("combobox", { name: "Prompt reference" })
    .inputValue();
  expect(
    (
      await request.patch("/api/v1/assets/" + id, {
        headers,
        data: { archived: true },
      })
    ).ok(),
  ).toBe(true);
  await click(page, "Save to My styles");
  await expect(page.getByText(/source was archived/)).toBeVisible();
  await expect(button(page, "Apply style")).toBeEnabled();
  await expect(page.getByText(/Unsaved edits stay/)).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: /Activity/ }).click();
  await page
    .locator(".job")
    .filter({ hasText: name })
    .getByText("Review", { exact: true })
    .click();
  await expect(page.getByLabel("Style name")).toHaveValue(name);
  await click(page, "Copy to Custom");
  await expect(description(page)).toHaveValue("Watercolor washes");
  const posted = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/prompts"),
  );
  await click(page, "Save as new");
  const record = await (await posted).json();
  expect(record.sourceAssetId).toBeUndefined();
  expect(record.role).toBe("style");
  await click(page, "Close");
  await expect(style(page)).toContainText("None");
  await page.getByRole("link", { name: "Describe" }).click();
  await expect(page.locator('option[value="style"]')).toHaveCount(0);
  await expect(page.locator(".recent")).not.toContainText(name);
  await page.getByRole("link", { name: "Library" }).click();
  await page.getByRole("link", { name: "Descriptions", exact: true }).click();
  await expect(page.locator(".library")).not.toContainText(name);
});

test("a delayed custom save never acknowledges newer wording", async ({
  page,
}, info) => {
  await page.goto("/");
  await click(page, "All styles");
  await click(page, "Custom");
  await page.getByLabel("Style name").fill("Delayed " + info.project.name);
  await description(page).fill("First wording");
  await page.route("**/prompts", async (r) => {
    if (r.request().method() === "GET") return r.continue();
    const response = await r.fetch();
    await description(page).fill("New wording");
    await r.fulfill({ response });
  });
  const done = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/prompts"),
  );
  await click(page, "Save as new");
  await done;
  await expect(button(page, "Save as new")).toBeEnabled();
  await expect(description(page)).toHaveValue("New wording");
  await expect(page.getByText("Saved to My styles.")).toHaveCount(0);
  await click(page, "Close");
  await click(page, "All styles");
  await click(page, "Custom");
  await expect(page.getByText("Saved to My styles.")).toHaveCount(0);
});

test("review retry reconciles the committed revision after offline detail lookup", async ({
  page,
}, info) => {
  await extract(page, "Reconnect-" + info.project.name + ".png");
  await description(page).fill("Fine crosshatching");
  await page.route("**/jobs/describe/*", (r) => r.abort(), { times: 1 });
  await page.route(
    "**/review",
    async (r) => {
      await r.fetch();
      await r.abort();
    },
    { times: 1 },
  );
  await click(page, "Save review");
  await expect(page.locator(".review [role=alert]")).toBeVisible();
  await expect(button(page, "Apply style")).toBeDisabled();
  await click(page, "Save review");
  await expect(button(page, "Apply style")).toBeEnabled();
  await click(page, "Apply style");
  await expect(style(page)).toContainText("Fine crosshatching");
});
test("late upload success cannot clear a later unconfirmed upload", async ({
  page,
}, info) => {
  const name = "Original-" + info.project.name + ".png";
  await extract(page, name);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let posts = 0;
  await page.route("**/assets", async (route) => {
    if (route.request().method() === "GET") return route.continue();
    const ordinal = ++posts;
    const response = await route.fetch();
    if (ordinal === 1) {
      await held;
      await route.fulfill({ response });
    } else await route.abort();
  });
  const started = page.waitForRequest(
    (r) => r.url().endsWith("/assets") && r.method() === "POST",
  );
  const input = page.getByLabel("Upload image");
  await input.setInputFiles(await file("First.png"));
  await started;
  await click(page, "Close");
  await page.getByRole("button", { name: /Activity/ }).click();
  await page
    .locator(".job")
    .filter({ hasText: name })
    .getByText("Review", { exact: true })
    .click();
  await input.setInputFiles(await file("Second.png"));
  const warning = page.getByText(/Upload unconfirmed for Second/);
  await expect(warning).toBeVisible();
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/assets") && r.request().method() === "POST",
  );
  release();
  await response;
  await expect(
    page.locator("option").filter({ hasText: "First.png" }).first(),
  ).toBeAttached();
  await expect(warning).toBeVisible();
  const confirm = page.waitForEvent("dialog").then((d) => d.dismiss());
  await input.setInputFiles(await file("Second.png"));
  await confirm;
  expect(posts).toBe(2);
});
