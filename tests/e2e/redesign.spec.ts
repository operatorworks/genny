import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { base, turbo, Batch, type SavedPrompt } from "@genny/contracts";
import sharp from "sharp";
import { origin } from "../fixtureOrigin.js";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const mode = (p: Page, name: string) =>
  p.getByRole("link", { name, exact: true }).click();
const prompt = (p: Page) => p.getByLabel("Prompt", { exact: true });
async function shot(p: Page, info: TestInfo, name: string) {
  expect(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll("main,aside,.stage,.recent")].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
    ),
  ).toBe(true);
  if (!process.env.GENNY_SHOTS) return;
  await p.evaluate(async () => {
    await Promise.all(
      [...document.images]
        .filter((img) => {
          const box = img.getBoundingClientRect();
          return (
            img.checkVisibility() &&
            box.width &&
            box.y < innerHeight &&
            box.bottom > 0 &&
            box.x < innerWidth &&
            box.right > 0
          );
        })
        .map((img) => {
          img.loading = "eager";
          return img.decode().catch(() => {});
        }),
    );
  });
  await p.screenshot({
    path:
      process.env.GENNY_SHOTS + "/" + info.project.name + "-" + name + ".png",
  });
}
async function generate(p: Page, label = "Generate 4") {
  const response = p.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await button(p, label).click();
  const result = await response;
  expect(result.status()).toBe(202);
  const batch = Batch.parse(await result.json());
  expect(result.request().postDataJSON().command.draft.model).toBe(
    batch.snapshot.draft.model,
  );
  return batch;
}
async function upload(p: Page, name: string) {
  const buffer = await sharp({
    create: { width: 64, height: 48, channels: 3, background: "gold" },
  })
    .png()
    .toBuffer();
  await p
    .getByLabel("Upload a photo")
    .setInputFiles({ name, mimeType: "image/png", buffer });
  await expect(p.locator(".drop img")).toHaveAttribute("alt", name);
}
test("stage, keyboard, third result and explicit Turbo edit switch", async ({
  page,
  request,
}, info) => {
  await page.route("**/api/v1/profiles", async (route) => {
    const rows = await (await route.fetch()).json();
    await route.fulfill({
      json: rows.filter(
        (r: { model: string; count: number }) =>
          r.model !== turbo || r.count === 0,
      ),
    });
  });
  await page.route("**/api/v1/batches/*", (route) => route.abort());
  await page.route("**/api/v1/batches", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { items: [] } })
      : route.continue(),
  );
  await page.goto("/#/studio");
  await expect(page.locator(".blank")).toBeVisible();
  await expect(
    page.getByLabel("Model").locator("option").first(),
  ).toBeEnabled();
  await shot(page, info, "empty");
  await page.unroute("**/api/v1/batches/*");
  await page.unroute("**/api/v1/batches");
  const size = page.viewportSize()!;
  if (size.width === 1440)
    expect(
      (await page.locator(".frame").boundingBox())!.width,
    ).toBeGreaterThanOrEqual(720);
  else {
    for (const el of await page
      .locator("button:visible, summary:visible, a:visible, select:visible")
      .all())
      expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(prompt(page)).toHaveCSS("font-size", "16px");
  }
  for (const width of [320, 768, 1100]) {
    await page.setViewportSize({ width, height: 840 });
    await shot(page, info, String(width));
  }
  await page.setViewportSize(size);
  await expect(page.locator("main button.primary")).toHaveCount(1);
  await prompt(page).fill("Paper lanterns");
  await page.getByLabel("Model").selectOption(turbo);
  const batch = await generate(page);
  expect(batch.snapshot.draft.model).toBe(turbo);
  expect(batch.slots).toHaveLength(4);
  await shot(page, info, "progress");
  await expect(page.locator(".photo")).toHaveCount(4, { timeout: 15000 });
  await page.locator(".strip button").nth(2).click();
  await expect(page.locator(".frame")).toBeInViewport({ ratio: 0.99 });
  await shot(page, info, "populated");
  await button(page, "Edit").click();
  await expect(page.getByLabel("Change instruction")).toBeFocused();
  await expect(button(page, "Generate edit (1)")).toBeDisabled();
  await expect(page.getByLabel("Change instruction")).toBeInViewport({
    ratio: 0.99,
  });
  await shot(page, info, "edit");
  await button(page, "Use Qwen Image 2.1").click();
  await page.getByLabel("Change instruction").fill("Cooler shadows");
  let confirmed = false;
  page.once("dialog", async (d) => {
    confirmed = true;
    await d.dismiss();
  });
  await button(page, "Back").click();
  expect(confirmed).toBe(true);
  await expect(page.getByLabel("Change instruction")).toHaveValue(
    "Cooler shadows",
  );
  const edit = await generate(page, "Generate edit (1)");
  expect(edit.snapshot.draft.model).toBe(base);
  expect(edit.slots).toHaveLength(1);
  const original = Batch.parse(
    await (await request.get("/api/v1/batches/" + batch.id)).json(),
  );
  expect(edit.parentOutputId).toBe(original.slots[2].outputId);
  await button(page, "Back").click();
  await expect(prompt(page)).toHaveValue("Paper lanterns");
  await button(page, "Pose").click();
  for (const name of ["Shot", "Inspect"])
    await expect(page.getByRole("group", { name, exact: true })).toBeVisible();
  await shot(page, info, "pose");
  await page.keyboard.press("Escape");
  await mode(page, "Library");
  await page.getByRole("link", { name: "Results", exact: true }).click();
  await expect(page.locator(".library .history").first()).toBeVisible();
  await page.getByRole("link", { name: "Descriptions", exact: true }).click();
  await expect(page.locator(".library .history")).toHaveCount(0);
  await page.getByRole("link", { name: "Results", exact: true }).click();
  await expect(page.locator(".library .history img").first()).toBeVisible();
  await shot(page, info, "library");
  await button(page, "Batch " + batch.id.slice(0, 8) + " · result 3").click();
  await expect(
    page.getByRole("link", { name: "Download PNG" }),
  ).toHaveAttribute("href", "/api/v1/assets/" + edit.parentOutputId + "/image");
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, info, "inspector");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Activity/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Activity/ })).toBeFocused();
});
test("expired preview, conflict and ambiguous batch replay retain exact intent across navigation", async ({
  page,
}, info) => {
  const requests: string[] = [];
  let expired = false;
  await page.route("**/api/v1/profiles", async (route) => {
    const rows = await (await route.fetch()).json();
    await route.fulfill({
      json: rows.map((r: { model: string }) =>
        r.model === turbo && expired
          ? { ...r, available: false, reason: "Evaluation expired" }
          : r,
      ),
    });
  });
  await page.goto("/");
  await prompt(page).fill("Silver birch");
  await page.getByLabel("Model").selectOption(turbo);
  await page.getByText("More", { exact: true }).click();
  await button(page, "Preview prompts").click();
  await expect(page.locator(".prompt-preview")).toBeVisible();
  await prompt(page).fill("Bronze birch " + info.project.name);
  await expect(page.locator(".prompt-preview")).toHaveCount(0);
  let conflict = true;
  await page.route("**/api/v1/batches", async (route) => {
    const r = route.request();
    if (r.method() !== "POST") return route.continue();
    expect(r.postDataJSON().command.draft.model).toBe(turbo);
    if (conflict) {
      conflict = false;
      return route.fulfill({
        status: 409,
        json: { message: "Preview outdated" },
      });
    }
    requests.push(r.headers()["idempotency-key"] + r.postData());
    if (requests.length <= 2) {
      await route.fetch();
      return route.abort();
    }
    await route.continue();
  });
  await button(page, "Generate 4").click();
  await expect(button(page, "Reload profiles and library")).toBeVisible();
  await expect(prompt(page)).toHaveValue("Bronze birch " + info.project.name);
  expired = true;
  await button(page, "Reload profiles and library").click();
  await expect(
    page.getByLabel("Model").locator("option").nth(1),
  ).toBeDisabled();
  await expect(button(page, "Generate 4")).toBeDisabled();
  await prompt(page).press("Control+Enter");
  expect(requests).toHaveLength(0);
  expired = false;
  await button(page, "Reload profiles and library").click();
  await expect(button(page, "Generate 4")).toBeEnabled();
  await prompt(page).press("Control+Enter");
  await expect(button(page, "Retry acknowledgement")).toBeVisible();
  await button(page, "Discard pending request").scrollIntoViewIfNeeded();
  await shot(page, info, "failure");
  await mode(page, "Library");
  await mode(page, "Create");
  await expect(prompt(page)).toBeDisabled();
  await expect(button(page, "New +")).toBeDisabled();
  await button(page, "Retry acknowledgement").click();
  await expect(prompt(page)).toBeEnabled();
  expect(requests.length).toBe(3);
  expect(new Set(requests).size).toBe(1);
  const batches = await (await page.request.get("/api/v1/batches")).json();
  expect(
    batches.items.filter(
      (b: Batch) =>
        b.snapshot.draft.freeText === "Bronze birch " + info.project.name &&
        b.snapshot.draft.model === turbo,
    ).length,
  ).toBe(1);
});
test("General review copies only corrected text with vision unavailable", async ({
  page,
}, info) => {
  let enabled = true;
  await page.route("**/api/v1/vision", (r) =>
    r.fulfill({ json: { available: enabled } }),
  );
  await page.goto("/#/describe");
  await upload(page, info.project.name + "-boat.png");
  await button(page, "Describe").click();
  const value = page.getByLabel("Generated prompt");
  await expect(value).toHaveValue("A gold boat");
  await value.focus();
  await value.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot(page, info, "description");
  await value.fill("A".repeat(2049));
  await expect(button(page, "Use in Create")).toBeDisabled();
  await value.fill("Golden hull");
  await button(page, "Use in Create").click();
  await expect(prompt(page)).toHaveValue("Golden hull");
  const batch = await generate(page);
  expect(batch.snapshot.inputs).toEqual([]);
  expect(batch.snapshot.draft.savedPromptIds).toEqual([]);
  enabled = false;
  await mode(page, "Describe");
  await expect(button(page, "Describe")).toBeDisabled();
  await expect(value).toHaveValue("Golden hull");
});
for (const branch of ["Edit", "Reroll"])
  for (const scope of ["general", "lighting"]) {
    test(
      branch +
        " to " +
        scope +
        " returns to a parentless grid after acknowledgement",
      async ({ page }, info) => {
        await page.goto("/");
        await prompt(page).fill("Harbor");
        await generate(page);
        await expect(page.locator(".photo")).toHaveCount(4, { timeout: 15000 });
        if (branch === "Edit") await button(page, "Edit").click();
        else {
          await button(page, "Result options").click();
          await button(page, "↻ Reroll 4").click();
        }
        await mode(page, "Describe");
        const name = info.project.name + branch + scope + ".png";
        await upload(page, name);
        await page.getByLabel("Describe as").selectOption(scope);
        await button(page, "Describe").click();
        const text = "A revised " + scope + " " + name;
        await page.getByLabel("Generated prompt").fill(text);
        const saves: string[] = [];
        if (scope === "lighting") {
          await page.route("**/review/save", async (route) => {
            const r = route.request();
            saves.push(r.headers()["idempotency-key"] + r.postData());
            if (saves.length <= 2) {
              await route.fetch();
              return route.abort();
            }
            await route.continue();
          });
          await button(page, "Use in Create").click();
          await expect(button(page, "Retry save")).toBeVisible();
          await expect(page.getByLabel("Generated prompt")).not.toBeEditable();
          await mode(page, "Library");
          await mode(page, "Describe");
        }
        page.once("dialog", (d) => d.accept());
        await button(page, "Use in Create").click();
        const batch = await generate(page);
        expect(batch.kind).toBe("grid");
        expect(batch.parentOutputId).toBeUndefined();
        expect(batch.snapshot.inputs).toHaveLength(0);
        if (scope === "general")
          expect(batch.snapshot.draft.freeText).toBe(text);
        else {
          expect(saves).toHaveLength(3);
          expect(new Set(saves).size).toBe(1);
          const prompts = (
            await (await page.request.get("/api/v1/prompts")).json()
          ).items.filter((p: SavedPrompt) => p.name === name);
          expect(prompts).toHaveLength(1);
          expect(batch.snapshot.draft.savedPromptIds).toEqual([prompts[0].id]);
          expect(batch.snapshot.prompts[0].text).toBe(text);
        }
      },
    );
  }
test("description receipt survives navigation, cancellation and successor retry", async ({
  page,
  request,
}, info) => {
  const headers = { origin };
  await page.goto("/#/describe");
  await upload(page, info.project.name + "-retry.png");
  const keys: string[] = [];
  await page.route("**/assets/*/describe", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length < 3) {
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  expect((await request.post("/fixture/pause", { headers })).ok()).toBeTruthy();
  try {
    await button(page, "Describe").click();
    await expect(button(page, "Retry description request")).toBeEnabled();
    await mode(page, "Create");
    await mode(page, "Describe");
    await button(page, "Retry description request").click();
    await button(page, "Cancel").click();
    await expect(button(page, "Retry")).toBeVisible();
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    await page.route("**/jobs/describe/*/retry", async (route) => {
      const response = await route.fetch();
      await expect(button(page, "View retry")).toBeVisible();
      await route.fulfill({ response });
    });
    const response = page.waitForResponse((r) => r.url().endsWith("/retry"));
    await button(page, "Retry").click();
    expect((await response).ok()).toBeTruthy();
  } finally {
    await request.post("/fixture/resume", { headers });
  }
  await expect(page.getByLabel("Generated prompt")).toHaveValue("A gold boat", {
    timeout: 15000,
  });
});
test("cancel unrelated work while editing a finished third slot without changing its parent", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await prompt(page).fill("A still life");
  const original = await generate(page);
  await expect(page.locator(".photo")).toHaveCount(4, { timeout: 15000 });
  const before = await (
    await request.get("/api/v1/batches/" + original.id)
  ).json();
  const headers = { origin };
  expect((await request.post("/fixture/pause", { headers })).ok()).toBeTruthy();
  try {
    await prompt(page).fill("Another scene");
    const unrelated = await generate(page);
    await page
      .locator(".recent")
      .getByRole("button", { name: new RegExp(original.id.slice(0, 8)) })
      .click();
    await expect(prompt(page)).toHaveValue("Another scene");
    await page.locator(".strip button").nth(2).click();
    await button(page, "Edit").click();
    const instruction = page.getByLabel("Change instruction");
    await instruction.fill("Add a window");
    await page.getByRole("button", { name: /Activity/ }).click();
    const group = page
      .getByRole("dialog")
      .locator("details")
      .filter({ hasText: unrelated.id.slice(0, 8) })
      .first();
    await group.getByRole("button", { name: "Cancel remaining" }).click();
    await expect
      .poll(
        async () =>
          (await (await request.get("/api/v1/batches/" + unrelated.id)).json())
            .status,
      )
      .toBe("cancelled");
    await page.keyboard.press("Escape");
    await expect(instruction).toHaveValue("Add a window");
    await expect(page.locator(".hero img")).toHaveAttribute(
      "src",
      "/api/v1/assets/" + before.slots[2].outputId + "/image",
    );
    expect(
      await (await request.get("/api/v1/batches/" + original.id)).json(),
    ).toEqual(before);
  } finally {
    await request.post("/fixture/resume", { headers });
  }
});
test("General replacement confirms even for overlength drafts", async ({
  page,
  request,
}, info) => {
  const name = "General replacement " + info.project.name;
  expect(
    (
      await request.post("/api/v1/prompts", {
        headers: { origin },
        data: { name, text: "Replace me", role: "general" },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/");
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  for (const text of ["unsaved", "x".repeat(2049)]) {
    await prompt(page).fill(text);
    page.once("dialog", (d) => d.dismiss());
    await button(page, "Add saved prompt " + name).click();
    await expect(prompt(page)).toHaveValue(text);
  }
});
test("acknowledged scoped prompts displace the same role during library outage", async ({
  page,
  request,
}, info) => {
  const name = "Replacement " + info.project.name;
  expect(
    (
      await request.post("/api/v1/prompts", {
        headers: { origin },
        data: { name, text: "Oil", role: "lighting" },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/#/describe");
  await upload(page, name + ".png");
  await page.getByLabel("Describe as").selectOption("lighting");
  await button(page, "Describe").click();
  await expect(page.getByLabel("Generated prompt")).toHaveValue(/gold boat/i);
  await page.route("**/api/v1/prompts", (route) => route.abort());
  await button(page, "Use in Create").click();
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await expect(page.locator("aside .chip")).toContainText(name + ".png");
  page.once("dialog", (d) => d.accept());
  await button(page, "Add saved prompt " + name).click();
  await expect(page.locator("aside .chip")).toHaveCount(1);
  await expect(page.locator("aside .chip")).toContainText(name);
});
test("Activity closes when following a saved review from Library", async ({
  page,
}, info) => {
  await page.goto("/#/describe");
  const name = "Saved link " + info.project.name + ".png";
  await upload(page, name);
  await button(page, "Describe").click();
  await button(page, "Save to prompts").click();
  await expect(page.getByText(/Already saved as/)).toBeVisible();
  await expect(button(page, "Discard local draft")).toHaveCount(0);
  await mode(page, "Library");
  await page.getByRole("button", { name: /Activity/ }).click();
  await page.getByRole("link", { name: "Saved to prompts" }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("h1")).toBeFocused();
});
test("Describe follows a cancelled job beyond the recent page", async ({
  page,
  request,
}, info) => {
  await page.route("**/jobs?view=recent", (r) =>
    r.fulfill({ json: { items: [], cursor: 999999 } }),
  );
  await page.goto("/#/describe");
  await upload(page, "cancel " + info.project.name + ".png");
  expect(
    (await request.post("/fixture/pause", { headers: { origin } })).ok(),
  ).toBeTruthy();
  try {
    await button(page, "Describe").click();
    const cancelled = page.waitForResponse((r) => r.url().endsWith("/cancel"));
    await button(page, "Cancel").click();
    await expect(button(page, "Retry")).toBeVisible();
    const id = (await (await cancelled).json()).id;
    await page.getByRole("button", { name: /Activity/ }).click();
    await button(page, "Load more recent jobs").click();
    const job = page.locator("#job-" + id);
    await expect(job.getByRole("button", { name: "Retry" })).toBeVisible();
    const retry = await request.post("/api/v1/jobs/describe/" + id + "/retry", {
      headers: { origin, "Idempotency-Key": crypto.randomUUID() },
      data: {},
    });
    expect(retry.ok()).toBe(true);
    await expect(job.getByRole("button", { name: "View retry" })).toBeVisible();
  } finally {
    await request.post("/fixture/resume", { headers: { origin } });
  }
});
test("acknowledged upload stays usable while the library is unavailable", async ({
  page,
}, info) => {
  await page.route("**/api/v1/prompts", (r) => r.abort());
  await page.goto("/#/describe");
  await expect(page.getByText(/Library unavailable/)).toBeVisible();
  await upload(page, info.project.name + " offline.png");
  await button(page, "Describe").click();
  await expect(page.getByLabel("Generated prompt")).toHaveValue("A gold boat");
});
test("a late generation acknowledgement cannot redirect an open Library inspector", async ({
  page,
}) => {
  await page.goto("/");
  await prompt(page).fill("First");
  const first = await generate(page);
  await expect(page.locator(".photo")).toHaveCount(4);
  const held = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  await page.route("**/api/v1/batches", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    held.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  await prompt(page).fill("Second");
  await button(page, "Generate 4").click();
  await held.promise;
  await mode(page, "Library");
  await page.getByRole("link", { name: "Results", exact: true }).click();
  await button(page, "Batch " + first.id.slice(0, 8) + " · result 3").click();
  const download = page.getByRole("link", { name: "Download PNG" });
  const href = await download.getAttribute("href");
  expect(href).toBeTruthy();
  const edit = page
    .getByRole("dialog")
    .getByRole("button", { name: "Edit", exact: true });
  await expect(edit).toBeDisabled();
  release.resolve();
  await expect(edit).toBeEnabled();
  await expect(download).toHaveAttribute("href", href!);
  await edit.click();
  await expect(page.getByLabel("Change instruction")).toBeVisible();
  await expect(page.locator("aside img").first()).toHaveAttribute("src", href!);
});
test("review conflict comparison finishes before a new save starts", async ({
  page,
}, info) => {
  await page.goto("/#/describe");
  await upload(page, info.project.name + " comparison.png");
  await button(page, "Describe").click();
  await page.getByLabel("Generated prompt").fill("Edited boat");
  const held = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  await page.route(
    "**/review/save",
    (r) =>
      r.fulfill({
        status: 409,
        json: { message: "Restore the source image before saving." },
      }),
    { times: 1 },
  );
  await page.route(
    "**/jobs/describe/*",
    async (r) => {
      held.resolve();
      await release.promise;
      await r.continue();
    },
    { times: 1 },
  );
  const save = button(page, "Save to prompts");
  await save.click();
  await held.promise;
  await expect(save).toBeDisabled();
  release.resolve();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText(/Already saved as/)).toBeVisible();
});
