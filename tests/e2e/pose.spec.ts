import { origin } from "../fixtureOrigin.js";
import { expect, test } from "@playwright/test";
import { Batch, type Asset } from "@genny/contracts";
import { portraits, scene } from "../fixtures/scene.js";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
test("pose assignments, review invalidation, approved frame and Repeat", async ({
  request,
  page,
}, info) => {
  const names = ["Fern", "Copper", "Azure"].map((n) => n + info.project.name);
  const title = "Concert prompt " + info.project.name;
  const saved = await request.post("/api/v1/prompts", {
    headers: { origin },
    data: { name: title, text: "At a concert", role: "general" },
  });
  expect(saved.ok()).toBeTruthy();
  const files = await portraits();
  for (const [i, name] of names.entries()) {
    const r = await request.post("/api/v1/assets", {
      headers: { origin },
      multipart: {
        role: "character",
        name,
        file: { name: "portrait.png", mimeType: "image/png", buffer: files[i] },
      },
    });
    expect(r.ok()).toBeTruthy();
  }
  await page.goto("/#/studio");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Pose");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("People").selectOption("3");
  await click(names[0]);
  await dialog.getByLabel("hair", { exact: true }).fill("short curls");
  await click("Add figure");
  await click(names[1]);
  await expect(page.getByRole("button", { name: "Use pose" })).toBeDisabled();
  await click("Add figure");
  await click(names[2]);
  await click("Swap with A");
  await expect(dialog.getByLabel("hair", { exact: true })).toHaveValue(
    "short curls",
  );
  await click("Nudge →");
  await click("Hide joint");
  await click("Undo");
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await click("Use pose");
  await click("Review pose");
  await expect(page.getByAltText("Prepared pose frame")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate pose (1)" }),
  ).toBeDisabled();
  await page.getByLabel("Approve this frame and prompt").check();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  const apply = page.getByRole("button", { name: new RegExp(title) });
  page.once("dialog", (d) => d.dismiss());
  await apply.click();
  await expect(apply).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await apply.click();
  await expect(page.locator("#main-prompt")).toHaveValue("At a concert");
  await expect(page.getByAltText("Prepared pose frame")).toHaveCount(0);
  await page.locator("#main-prompt").press("Control+Enter");
  await page.getByLabel("Approve this frame and prompt").check();
  const submit = page.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await click("Generate pose (1)");
  const batch = Batch.parse(await (await submit).json());
  expect(batch.slots).toHaveLength(1);
  expect(batch.snapshot.inputs[0].kind).toBe("board");
  await expect(page.locator(".photo")).toHaveCount(1, { timeout: 15000 });
  await click("Result options");
  await page
    .getByRole("combobox", { name: "Compare", exact: true })
    .selectOption("overlay");
  await expect(page.locator(".comparison svg")).toBeVisible();
  await page.getByLabel("Split", { exact: true }).fill("28");
  await click("Repeat");
  await click("Review pose");
  await expect(page.getByAltText("Prepared pose frame")).toBeVisible();
});
test("detector failure keeps scratch, count correction, keyboard and touch", async ({
  page,
}, info) => {
  await page.goto("/#/studio");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Pose");
  await click("Add figure");
  const dialog = page.getByRole("dialog");
  const canvas = dialog.locator("svg");
  const viewport = dialog.locator(".pose-scroll");
  await expect(viewport).toBeInViewport({ ratio: 0.98 });
  expect(
    await viewport.evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeLessThanOrEqual(1);
  await dialog.getByRole("slider", { name: "Zoom" }).fill("2");
  expect(
    await viewport.evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeGreaterThan(0);
  await dialog.getByRole("slider", { name: "Zoom" }).fill("1");
  const joint = canvas.locator("g").last().locator("circle").first();
  const before = Number(await joint.getAttribute("cx"));
  await dialog
    .getByRole("combobox", { name: "Move", exact: true })
    .selectOption("0");
  await page.getByRole("button", { name: "Nudge ←" }).press("Enter");
  await expect(joint).toHaveAttribute("cx", String(before - 1));
  await joint.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = (await joint.boundingBox())!,
    x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  if (info.project.name === "phone") {
    const c = await page.context().newCDPSession(page);
    for (const [type, dx] of [
      ["touchStart", 0],
      ["touchMove", -25],
      ["touchEnd", 0],
    ] as const)
      await c.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: x + dx, y }],
      });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 25, y);
    await page.mouse.up();
  }
  await expect
    .poll(async () => Number(await joint.getAttribute("cx")))
    .toBeLessThan(before - 10);
  const after = await joint.getAttribute("cx");
  let attempts = 0;
  await page.route("**/api/v1/pose/extract", async (route) => {
    attempts++;
    await route.fulfill({
      status: 503,
      json: { message: "Try another photo" },
    });
  });
  page.on("dialog", (d) => d.accept());
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "source.png",
    mimeType: "image/png",
    buffer: (await portraits())[0],
  });
  await expect(dialog.getByText("Try another photo")).toBeVisible();
  await expect(joint).toHaveAttribute("cx", after!);
  expect(attempts).toBe(1);
});
test("Undo and Reset sync the pose photo, warnings and availability", async ({
  page,
  request,
}, info) => {
  const refs: Asset[] = [];
  const files = await portraits();
  for (const [i, buffer] of files.entries()) {
    const result = await request.post("/api/v1/assets", {
      headers: { origin },
      multipart: {
        role: i === 2 ? "character" : "pose",
        name: "Undo " + info.project.name + i,
        file: { name: "image.png", mimeType: "image/png", buffer },
      },
    });
    expect(result.ok()).toBeTruthy();
    refs.push(await result.json());
  }
  const [a, b, character] = refs;
  const attempts: string[] = [];
  await page.route("**/api/v1/pose/extract", async (route) => {
    const { assetId } = route.request().postDataJSON();
    attempts.push(assetId);
    const { id, joints } = scene(48, 64, 1).figures[0];
    await route.fulfill({
      json: {
        width: 48,
        height: 64,
        origin: {
          kind: "photo",
          assetId,
          hash: "1".repeat(64),
          detectorRevision: "fixture",
        },
        candidates: [{ id, joints }],
        warnings: assetId === a.id ? [] : ["Check second photo"],
      },
    });
  });
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Pose");
  const dialog = page.getByRole("dialog");
  const source = dialog.getByRole("combobox", { name: "Pose photo" });
  const canvas = dialog.locator("svg image");
  const extract = async (asset: Asset) => {
    await source.selectOption(asset.id);
    await click("Extract pose");
    await expect(canvas).toHaveAttribute("href", asset.imageUrl);
  };
  await extract(a);
  await click(character.name);
  await extract(b);
  await expect(dialog.getByText("Check second photo")).toBeVisible();
  await click("Undo");
  await expect(source).toHaveValue(a.id);
  await expect(canvas).toHaveAttribute("href", a.imageUrl);
  await expect(dialog.getByText("Check second photo")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Use pose" })).toBeEnabled();
  await click("Extract pose");
  await expect.poll(() => attempts).toEqual([a.id, b.id, a.id]);
  await click("Reset");
  await expect(source).toHaveValue("");
  await expect(canvas).toHaveCount(0);
  await extract(a);
  await click(character.name);
  const archive = await request.patch("/api/v1/assets/" + a.id, {
    headers: { origin },
    data: { archived: true },
  });
  expect(archive.ok()).toBeTruthy();
  await dialog.locator("input[type=file]").setInputFiles({
    name: "New source.png",
    mimeType: "image/png",
    buffer: files[1],
  });
  await expect(dialog.getByText("Check second photo")).toBeVisible();
  await click("Undo");
  await expect(source).toHaveValue("");
  await expect(
    dialog.getByRole("button", { name: "Extract pose" }),
  ).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Use pose" })).toBeDisabled();
  await expect(
    dialog.getByText(/Restore the original pose photo/),
  ).toBeVisible();
  await extract(b);
  await click(character.name);
  await expect(dialog.getByRole("button", { name: "Use pose" })).toBeEnabled();
});
test("choosing the comparison tile as the primary result resets Compare", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("#main-prompt").fill("Distant mountain");
  await page.getByRole("button", { name: "Generate 4" }).click();
  await expect(page.locator(".strip .photo")).toHaveCount(4, {
    timeout: 15000,
  });
  await page.getByRole("button", { name: "Result options" }).click();
  const dialog = page.getByRole("dialog");
  const target = dialog.locator(".strip button").nth(1);
  const src = (await target.locator("img").getAttribute("src"))!;
  const compare = dialog.getByRole("combobox", { name: "Compare" });
  await compare.selectOption(src);
  await expect(dialog.getByAltText("Comparison")).toHaveAttribute("src", src);
  await target.click();
  await expect(dialog.getByAltText("Full result")).toHaveAttribute("src", src);
  await expect(compare).toHaveValue("");
  await expect(dialog.getByAltText("Comparison")).toHaveCount(0);
});
