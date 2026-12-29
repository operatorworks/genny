import { origin } from "../fixtureOrigin.js";
import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import sharp from "sharp";
import { Batch, type Page } from "@genny/contracts";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
test("compose, recover, reroll and branch without changing ancestors", async ({
  page,
  request,
}, info) => {
  const label = info.project.name;
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await page.getByRole("link", { name: "Library" }).click();
  await page.getByRole("button", { name: "Manage references" }).click();
  const drawer = page.getByRole("dialog");
  const role = drawer.locator('select[name="role"]');
  for (const r of ["character", "pose", "scene", "prompt", "prompt2"]) {
    const kind = r.startsWith("prompt") ? "prompt" : r;
    await role.selectOption(kind);
    await drawer.getByPlaceholder("Name", { exact: true }).fill(label + r);
    if (kind === "prompt")
      await drawer.getByPlaceholder("Saved prompt").fill(label + r + " ink");
    else
      await drawer.locator("[type=file]").setInputFiles({
        name: r + ".png",
        mimeType: "image/png",
        buffer: await sharp({
          create: {
            width: 10,
            height: r.length,
            channels: 3,
            background: "red",
          },
        })
          .png()
          .toBuffer(),
      });
    await click("Save " + kind);
    await expect(
      drawer.getByText("+ " + label + r, { exact: true }),
    ).toBeVisible();
  }
  await click("Close");
  await page.getByRole("link", { name: "Create", exact: true }).click();
  await page.reload();
  await page.getByRole("link", { name: "Library" }).click();
  await page.getByRole("button", { name: "Manage references" }).click();
  for (const r of ["character", "pose", "scene", "prompt", "prompt2"]) {
    await role.selectOption(r.startsWith("prompt") ? "prompt" : r);
    if (r === "prompt2") page.once("dialog", (d) => d.accept());
    await click("+ " + label + r);
  }
  await click("Close");
  await page.getByRole("link", { name: "Create", exact: true }).click();
  const model = page.getByLabel("Model");
  await expect(model.locator("option").nth(1)).toBeDisabled();
  await model.selectOption({ index: 0 });
  async function history() {
    const data: Page<Batch> = await (
      await request.get("/api/v1/batches")
    ).json();
    return data.items.map((b) => Batch.parse(b));
  }
  async function generate(n = 4) {
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/batches") &&
        r.request().method() === "POST" &&
        r.status() === 202,
    );
    await click(n === 1 ? "Generate edit (1)" : "Generate 4");
    const batch = Batch.parse(await (await response).json());
    await expect
      .poll(
        async () => (await history()).find((b) => b.id === batch.id)?.status,
        { timeout: 12000 },
      )
      .toBe("complete");
    await expect(page.locator(".photo")).toHaveCount(n);
    return (await history()).find((b) => b.id === batch.id)!;
  }
  let lost = false;
  await page.route("**/api/v1/batches", async (route) => {
    if (!lost && route.request().method() === "POST") {
      lost = true;
      await route.fetch();
      return route.abort();
    }
    await route.continue();
  });
  await page.getByText("More", { exact: true }).click();
  await expect(page.getByLabel("Pose input")).toHaveValue("guide");
  const first = await generate();
  const poseInput = first.snapshot.inputs[1];
  if (poseInput.kind !== "asset") throw Error();
  expect(poseInput.preparedHash).not.toBe(poseInput.hash);
  const prepared = await request.get(
    "/api/v1/batches/" + first.id + "/inputs/1/image",
  );
  expect(
    createHash("sha256")
      .update(await prepared.body())
      .digest("hex"),
  ).toBe(poseInput.preparedHash);
  expect(first.snapshot.inputs).toHaveLength(3);
  expect(
    new Set(first.slots.map((s) => s.attempts[0].effectivePrompt)).size,
  ).toBe(4);
  await page.getByRole("link", { name: "Library" }).click();
  await page.getByRole("button", { name: "Manage references" }).click();
  await drawer
    .getByText("+ " + label + "character", { exact: true })
    .locator("..")
    .getByText("Archive")
    .click();
  await expect(
    drawer.getByText("+ " + label + "character", { exact: true }),
  ).toHaveCount(0);
  await click("Close");
  await page.getByRole("link", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Result options" }).click();
  await click("↻ Reroll 4");
  const reroll = await generate();
  expect(reroll.sourceBatchId).toBe(first.id);
  expect(
    reroll.snapshot.directives.some((d) =>
      new Set(first.snapshot.directives).has(d),
    ),
  ).toBe(false);
  await page.getByRole("button", { name: "Result options" }).click();
  await click("← Source batch");
  await expect(page.locator("h1")).toBeFocused();
  await page.locator(".strip button").nth(1).click();
  await page.getByRole("button", { name: "Result options" }).click();
  await click("Vary 4");
  const variation = await generate();
  expect(variation.parentOutputId).toBe(first.slots[1].outputId);
  const result = await request.get(
    "/api/v1/assets/" + first.slots[1].outputId + "/image",
  );
  expect(variation.snapshot.inputs[0].preparedHash).toBe(
    createHash("sha256")
      .update(await result.body())
      .digest("hex"),
  );
  await click("Edit");
  await page.getByLabel("Change instruction").fill("Cooler light");
  const refined = await generate(1);
  expect(refined.parentOutputId).toBe(variation.slots[0].outputId);
  await page.reload();
  await expect(page.locator(".photo")).toHaveCount(1);
  const batches = (await history()).filter((b) =>
    b.snapshot.text.includes(label + "prompt2 ink"),
  );
  expect(batches.flatMap((b) => b.slots)).toHaveLength(13);
  expect(batches.at(-1)).toEqual(first);
  await page.getByRole("link", { name: "Library" }).click();
  await page
    .getByRole("button", {
      name: "Batch " + first.id.slice(0, 8) + " · result 1",
    })
    .click();
  await click("Vary 4");
  expect((await generate()).sourceBatchId).toBe(first.id);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("preview each reference subset and text alone", async ({
  request,
}, info) => {
  const headers = { origin };
  const assets = (await (await request.get("/api/v1/assets")).json()).items;
  for (let bits = 0; bits < 8; bits++) {
    const draft: Record<string, unknown> = {
      model: "qwen-image-21",
      freeText: bits ? "" : "Winter",
      savedPromptIds: [],
    };
    for (const [i, role] of ["character", "pose", "scene"].entries()) {
      const file = await sharp({
        create: { width: 2, height: 2, channels: 3, background: "blue" },
      })
        .png()
        .toBuffer();
      if (bits === 0)
        assets.unshift(
          await (
            await request.post("/api/v1/assets", {
              headers,
              multipart: {
                role,
                name: "subset-" + info.project.name,
                file: { name: "ref.png", mimeType: "image/png", buffer: file },
              },
            })
          ).json(),
        );
      draft[role] =
        bits & (1 << i)
          ? [assets.find((a: { role: string }) => a.role === role).id]
          : [];
    }
    const result = await request.post("/api/v1/preview", {
      headers,
      data: { kind: "grid", draft },
    });
    expect(result.ok()).toBe(true);
    expect((await result.json()).effectivePrompts[0]).toContain(
      bits ? "Compose one coherent image" : "Winter",
    );
  }
});
test("reconnect after gateway error, edit long prompt and retry a failed tile", async ({
  page,
  request,
}) => {
  let connections = 0;
  await page.route("**/api/v1/events", (route) =>
    ++connections === 1 ? route.fulfill({ status: 502 }) : route.continue(),
  );
  await page.goto("/");
  await page.getByLabel("Prompt", { exact: true }).fill("A".repeat(1950));
  await page.getByText("Generate 4", { exact: true }).click();
  await expect(page.getByText(/2048 UTF/)).toBeVisible();
  await page.getByText("More", { exact: true }).click();
  await page.getByText("Variation directions").click();
  for (let i = 1; i <= 4; i++)
    await page.getByLabel("Direction " + i).fill(String(i));
  await expect.poll(() => connections, { timeout: 8000 }).toBeGreaterThan(1);
  await expect(page.getByText(/Connection interrupted/)).toHaveCount(0);
  const arm = await request.post("/fixture/fail-once", {
    headers: { origin },
  });
  expect(arm.ok()).toBe(true);
  await page.getByText("Generate 4", { exact: true }).click();
  let drops = 0;
  await page.route("**/slots/*/retry", async (route) => {
    if (!drops++) {
      await route.fetch();
      return route.abort();
    }
    await route.continue();
  });
  const retry = page
    .locator(".tile")
    .first()
    .getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.locator(".photo")).toHaveCount(4, { timeout: 12000 });
  const latest = Batch.parse(
    (await (await request.get("/api/v1/batches")).json()).items[0],
  );
  expect(latest.slots.map((s) => s.attempts.length)).toEqual([2, 1, 1, 1]);
  expect(drops).toBe(2);
});
test("generate with Turbo, vary and refine the same result with base Qwen", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const model = page.getByLabel("Model");
  const base = "qwen-image-21",
    turbo = "qwen-image-21-turbo-heretic";
  async function generate(count: number) {
    const posted = page.waitForResponse(
      (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
    );
    await page
      .getByText(count === 1 ? "Generate edit (1)" : "Generate 4", {
        exact: true,
      })
      .click();
    const { id } = Batch.parse(await (await posted).json());
    const read = async () =>
      Batch.parse(await (await request.get("/api/v1/batches/" + id)).json());
    await expect
      .poll(async () => (await read()).status, { timeout: 10000 })
      .toBe("complete");
    await expect(page.locator(".photo")).toHaveCount(count);
    return read();
  }
  await model.selectOption(turbo);
  await page
    .getByLabel("Prompt", { exact: true })
    .fill("Tiny robot among wildflowers");
  const original = await generate(4);
  expect(original.snapshot.settings.steps).toBe(8);
  expect(original.snapshot.draft.model).toBe(turbo);
  const parent = original.slots[1].outputId;
  const bytes = await (
    await request.get("/api/v1/assets/" + parent + "/image")
  ).body();
  for (const count of [4, 1]) {
    await page.locator(".strip button").nth(1).click();
    if (count === 4) {
      await page.getByRole("button", { name: "Result options" }).click();
    }
    await page
      .getByRole("button", {
        name: count === 4 ? "Vary 4" : "Edit",
        exact: true,
      })
      .click();
    await model.selectOption(base);
    if (count === 1)
      await page
        .getByLabel("Change instruction")
        .fill("Change the sky to pink");
    const branch = await generate(count);
    expect(branch.snapshot.draft.model).toBe(base);
    expect(branch.snapshot.settings.steps).toBe(25);
    expect(branch.sourceBatchId).toBe(original.id);
    expect(branch.parentOutputId).toBe(parent);
    expect(branch.snapshot.inputs[0].preparedHash).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
    await page.getByRole("button", { name: "Result options" }).click();
    await page.getByText("← Source batch").click();
    await expect(page.locator(".photo")).toHaveCount(4);
  }
  expect(
    Batch.parse(
      await (await request.get("/api/v1/batches/" + original.id)).json(),
    ),
  ).toEqual(original);
});

test("workspace modes support links, reload, back and a retained studio draft", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Prompt", { exact: true }).fill("Study in sienna");
  for (const name of ["Library", "Describe"]) {
    await page.getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp("#/" + name.toLowerCase() + "$"));
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeFocused();
    await expect(page.getByLabel("Model")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("textbox", { name: "Prompt", exact: true }),
  ).toHaveValue("Study in sienna");
  for (const name of ["Library", "Describe"]) {
    await page.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
});

test("turn a prompt reference into an edited reusable prompt", async ({
  page,
}, info) => {
  const title = info.project.name + " boat study";
  await page.goto("/#/library");
  await page.getByRole("button", { name: "Manage references" }).click();
  await page.locator('select[name="role"]').selectOption("prompt-reference");
  await page.getByPlaceholder("Name", { exact: true }).fill(title);
  await page.locator("[type=file]").setInputFiles({
    name: "boat.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 30, height: 30, channels: 3, background: "gold" },
    })
      .png()
      .toBuffer(),
  });
  await page.getByRole("button", { name: "Save prompt reference" }).click();
  const card = page.locator("article").filter({ hasText: title });
  await card.getByRole("button", { name: "Open in Describe" }).click();

  await page.getByRole("button", { name: "Describe", exact: true }).click();
  const review = page.locator(".review");
  await expect(review.getByLabel("Generated prompt")).toHaveValue(
    "A gold boat",
  );
  await review.getByLabel("Generated prompt").fill("A gold boat at sunset");
  const patch = page.waitForResponse(
    (r) => r.url().endsWith("/review") && r.request().method() === "PATCH",
  );
  await review.getByRole("button", { name: "Save draft" }).click();
  const patched = await patch;
  expect(patched.ok()).toBeTruthy();
  const { revision } = await patched.json();
  await expect(review.getByLabel("Generated prompt")).toHaveValue(
    "A gold boat at sunset",
  );
  await page.reload();
  await page
    .locator(".timeline")
    .getByRole("button", { name: new RegExp(title) })
    .click();
  await expect(review.getByLabel("Generated prompt")).toHaveValue(
    "A gold boat at sunset",
  );
  const other = await page.request.patch(patched.url(), {
    headers: { origin: new URL(page.url()).origin },
    data: { revision, name: title, text: "Changed in another tab" },
  });
  expect(other.ok()).toBeTruthy();
  await review.getByLabel("Generated prompt").fill("Local version");
  await review.getByRole("button", { name: "Save draft" }).click();
  await expect(review.getByText("Changed in another tab")).toBeVisible();
  await expect(review.getByLabel("Generated prompt")).toHaveValue(
    "Local version",
  );
  await review.getByRole("button", { name: /Keep local/ }).click();
  await expect(review.getByText("Changed in another tab")).toHaveCount(0);
  await review.getByLabel("Generated prompt").fill("A gold boat at sunset");
  const saved = page.waitForResponse((r) => r.url().endsWith("/review/save"));
  await review.getByRole("button", { name: "Save to prompts" }).click();
  expect((await saved).ok()).toBeTruthy();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.locator(".gallery button").filter({ hasText: title }).click();
  const posted = page.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Generate 4" }).click();
  expect(Batch.parse(await (await posted).json()).snapshot.text).toContain(
    "A gold boat at sunset",
  );
});

test("choose a library pose directly in Studio and switch from text-only Turbo", async ({
  page,
  request,
}, info) => {
  const name = "studio-pose-" + info.project.name;
  const response = await request.post("/api/v1/assets", {
    headers: { origin, "x-genny-owner": "fixture" },
    multipart: {
      role: "pose",
      name,
      file: {
        name: "pose.png",
        mimeType: "image/png",
        buffer: await sharp({
          create: {
            width: 1592,
            height: 782,
            channels: 3,
            background: "green",
          },
        })
          .png()
          .toBuffer(),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  const pose = await response.json();
  await page.goto("/#/studio");
  await page.getByLabel("Model").selectOption("qwen-image-21-turbo-heretic");
  const add = page.getByRole("button", {
    name: "Add pose " + name,
    exact: true,
  });
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await add.click();
  await expect(page.locator("aside .chip")).toContainText("pose / " + name);
  await page.getByRole("button", { name: "Use Qwen Image 2.1" }).click();
  await expect(page.locator(".prompt-preview")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Generate 4" })).toBeEnabled();
  const submitted = page.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Generate 4" }).click();
  const batch = Batch.parse(await (await submitted).json());
  expect(batch.snapshot.text).toContain("Match the posture from image 1");
  expect(
    batch.snapshot.inputs.map((i) => i.kind === "asset" && i.asset.id),
  ).toEqual([pose.id]);
  expect(batch.snapshot.draft.model).toBe("qwen-image-21");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(add).toBeVisible();
  await page.getByRole("button", { name: "Browse library" }).click();
  const library = page.getByRole("dialog", { name: "Browse library" });
  await library.locator('select[name="role"]').selectOption("pose");
  await library.getByPlaceholder("Search by name").fill(name);
  await library.getByRole("button", { name: "+ " + name, exact: true }).click();
  await expect(page).toHaveURL(/#\/studio$/);
  await library.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("aside .chip")).toContainText("pose / " + name);
});

test("create a style in the drawer and retain it through prompt and model changes", async ({
  page,
}, info) => {
  const name = "Style " + info.project.name;
  await page.goto("/");
  const main = page.locator("#main-prompt");
  await main.fill("A lighthouse");
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await page.getByRole("button", { name: "Browse library" }).click();
  const drawer = page.getByRole("dialog", { name: "Browse library" });
  await drawer.locator("select[name=role]").selectOption("prompt-reference");
  await drawer.getByPlaceholder("Name", { exact: true }).fill(name);
  await drawer.locator("[type=file]").setInputFiles({
    name: "wash.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 26, height: 26, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer(),
  });
  await drawer.getByRole("button", { name: "Save prompt reference" }).click();
  const source = drawer.locator("article").filter({ hasText: name });
  await source.getByRole("button", { name: "Open in Describe" }).click();
  await page.getByLabel("Describe as").selectOption("style");
  await page.getByRole("button", { name: "Describe", exact: true }).click();
  const card = page.locator(".review");
  await expect(card.getByLabel("Generated prompt")).toHaveValue(/watercolor/i);
  await card
    .getByLabel("Generated prompt")
    .fill("Transparent watercolor washes");
  const save = page.waitForResponse((r) => r.url().endsWith("/review/save"));
  await card.getByRole("button", { name: "Save to prompts" }).click();
  expect((await save).ok()).toBeTruthy();
  await page.getByRole("link", { name: "Create", exact: true }).click();
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await page
    .getByRole("button", { name: "Add saved prompt " + name, exact: true })
    .click();
  await expect(main).toHaveValue("A lighthouse");
  await expect(page.locator("aside .chip")).toHaveCount(1);
  await expect(page.locator("aside .chip")).toContainText("style");
  await main.fill("A sailboat");
  await page.getByLabel("Model").selectOption({ index: 1 });
  const post = page.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Generate 4" }).click();
  const batch = Batch.parse(await (await post).json());
  expect(batch.snapshot.inputs).toHaveLength(0);
  expect(batch.snapshot.draft.freeText).toBe("A sailboat");
  expect(batch.snapshot.prompts.map((p) => p.role)).toEqual(["style"]);
  expect(
    batch.snapshot.text.split("Transparent watercolor washes"),
  ).toHaveLength(2);
});

test("cancel paused generation and retry a single tile after reload", async ({
  request,
  page,
}) => {
  const headers = { origin };
  expect((await request.post("/fixture/pause", { headers })).ok()).toBeTruthy();
  try {
    await page.goto("/");
    await page.getByLabel("Prompt", { exact: true }).fill("Folding screen");
    const post = page.waitForResponse(
      (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Generate 4" }).click();
    const batch = Batch.parse(await (await post).json());
    await page.getByRole("button", { name: /Activity/ }).click();
    const group = page
      .locator("details")
      .filter({ hasText: batch.id.slice(0, 8) })
      .first();
    await expect(group.locator(".job")).toHaveCount(4);
    const keys: string[] = [];
    await page.route("**/batches/" + batch.id + "/cancel", async (route) => {
      keys.push(route.request().headers()["idempotency-key"]);
      if (keys.length <= 2) {
        await route.fetch();
        return route.abort();
      }
      await route.continue();
    });
    await group.getByRole("button", { name: "Cancel remaining" }).click();
    await expect.poll(() => keys.length).toBe(2);
    expect(keys[0]).toBe(keys[1]);
    await expect
      .poll(
        async () =>
          Batch.parse(
            await (await request.get("/api/v1/batches/" + batch.id)).json(),
          ).status,
      )
      .toBe("cancelled");
    await group
      .getByRole("button", { name: "Retry", exact: true })
      .first()
      .click();
    await group.getByRole("button", { name: "Cancel remaining" }).click();
    await expect.poll(() => keys.length).toBe(3);
    expect(keys[2]).not.toBe(keys[0]);
    await expect
      .poll(
        async () =>
          Batch.parse(
            await (await request.get("/api/v1/batches/" + batch.id)).json(),
          ).status,
      )
      .toBe("cancelled");
    await page.reload();
    await page.getByRole("button", { name: /Activity/ }).click();
    await group.getByRole("button", { name: "View batch" }).click();
    await expect(
      page.getByRole("button", { name: "Retry", exact: true }),
    ).toHaveCount(4);
    await page
      .getByRole("button", { name: "Retry", exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("button", { name: "Retry", exact: true }),
    ).toHaveCount(3);
  } finally {
    await request.post("/fixture/resume", { headers });
  }
  await expect(page.locator(".photo")).toHaveCount(1, { timeout: 12000 });
});

test("edit a saved prompt and preserve local changes on conflict", async ({
  page,
  request,
}, info) => {
  const name = "Sketch " + info.project.name;
  const created = await request.post("/api/v1/prompts", {
    headers: { origin },
    data: { name, text: "Ink", role: "general" },
  });
  expect(created.ok()).toBeTruthy();
  const { id } = await created.json();
  await page.goto("/#/library");
  await page.getByRole("button", { name: "Manage references" }).click();
  const prompts = () =>
    page.locator('select[name="role"]').selectOption("prompt");
  await prompts();
  const card = page.getByRole("article").filter({ hasText: name });
  const editor = page.getByRole("form", { name: "Edit saved prompt" });
  await card.getByRole("button", { name: "Edit prompt" }).click();
  await expect(editor.getByLabel("Prompt text")).toHaveValue("Ink");
  await editor.getByLabel("Prompt name").fill(name + " revised");
  await editor.getByLabel("Prompt text").fill("Blue ink");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(card.getByText("Blue ink")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Manage references" }).click();
  await prompts();
  await card.getByRole("button", { name: "Edit prompt" }).click();
  await editor.getByLabel("Prompt text").fill("Local ink");
  const rename = await request.patch("/api/v1/prompts/" + id, {
    data: { name: name + " remote" },
    headers: { origin },
  });
  expect(rename.ok()).toBeTruthy();
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await expect(editor.getByLabel("Prompt text")).toHaveValue("Local ink");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await card.getByRole("button", { name: "+ " + name + " remote" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("link", { name: "Create", exact: true }).click();
  await expect(page.locator("#main-prompt")).toHaveValue(/Blue ink/);
});
