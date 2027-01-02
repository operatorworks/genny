import { origin } from "../fixtureOrigin.js";
import { expect, test } from "@playwright/test";
import { base, Batch, type Asset } from "@genny/contracts";
import { createHash } from "node:crypto";
import { projectScene } from "@genny/pose3d";
import { portraits } from "../fixtures/scene.js";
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
  const position = await dialog.getByLabel("Shot position").innerText();
  await click("Use pose");
  const prepared = page.waitForResponse((r) => r.url().endsWith("/preview"));
  await click("Review pose");
  const response = await prepared;
  expect(response.ok()).toBeTruthy();
  const command = response.request().postDataJSON();
  const projections = projectScene(command.draft.mapped.scene);
  const { x, y } = projections[2].points[15];
  expect(position).toContain("X " + x.toFixed(2) + " · Y " + y.toFixed(2));
  const { mapped } = await response.json();
  expect(mapped.targets[2].points[15]).toEqual([
    expect.closeTo(x, 1),
    expect.closeTo(y, 1),
  ]);

  await expect(page.getByAltText("Prepared pose frame")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generate pose (1)" }),
  ).toBeDisabled();
  await page.getByLabel("Approve this frame and prompt").check();
  await click("Edit pose");
  await dialog.getByText("Inspection controls").click();
  await click("Orbit left");
  await click("Pan right");
  await click("Zoom in");
  await click("Front / back");
  await dialog.getByLabel("Mannequin", { exact: true }).uncheck();
  await click("Use pose");
  await expect(page.getByLabel("Approve this frame and prompt")).toBeChecked();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("link", { name: "Descriptions", exact: true }).click();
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
  expect(batch.snapshot.draft.model).toBe(base);
  expect(batch.snapshot.settings.steps).toBe(25);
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
  const shot = dialog.getByRole("group", { name: "Shot", exact: true }),
    inspect = dialog.getByRole("group", { name: "Inspect", exact: true });
  await shot.scrollIntoViewIfNeeded();
  await expect(shot).toBeInViewport();
  await expect(inspect).toBeInViewport();
  const joint = shot.getByRole("button", { name: /B · Left shoulder/ });
  await dialog
    .getByRole("combobox", { name: "Move", exact: true })
    .selectOption("11");
  const pos = dialog.getByLabel("Shot position");
  const yValue = async () => Number((await pos.innerText()).split(" ")[4]);
  const before = await yValue();
  await page.getByRole("button", { name: "Nudge ↑" }).press("Enter");
  await expect.poll(yValue).toBeCloseTo(before - 1, 1);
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
        touchPoints: type === "touchEnd" ? [] : [{ x, y: y + dx }],
      });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 25);
    await page.mouse.up();
  }
  await expect.poll(yValue).toBeLessThan(before - 10);
  await click("Undo");
  expect(await yValue()).toBeCloseTo(before - 1, 1);
  const after = await pos.innerText();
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
  await expect(pos).toHaveText(after);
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
    if (attempts.length === 3)
      return route.fulfill({
        status: 503,
        json: { message: "Replacement failed" },
      });
    const id = crypto.randomUUID(),
      joints = Array(33).fill(null);
    joints[0] = { x: 0.5, y: 0.4, confidence: 0.95 };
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
  const source = dialog.getByLabel("Pose photo", { exact: true });
  const canvas = dialog
    .getByRole("group", { name: "Shot", exact: true })
    .locator("image");
  const extract = async (asset: Asset) => {
    await click("From photo…");
    await click(asset.name + " · Pose photo");
    await expect(canvas).toHaveAttribute("href", asset.imageUrl);
  };
  await extract(a);
  await click(character.name);
  await extract(b);
  await expect(dialog.getByText("Check second photo")).toBeVisible();
  await click("Extract pose");
  await expect(dialog.getByText("Replacement failed")).toBeVisible();
  await expect(dialog.getByText("Check second photo")).toBeVisible();
  await click("Undo");
  await expect(source).toHaveAttribute("data-id", a.id);
  await expect(canvas).toHaveAttribute("href", a.imageUrl);
  await expect(dialog.getByText("Check second photo")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Use pose" })).toBeEnabled();
  await click("Extract pose");
  await expect.poll(() => attempts).toEqual([a.id, b.id, b.id, a.id]);
  await click("Reset");
  await expect(source).toHaveCount(0);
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
  await expect(source).toHaveCount(0);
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

test("photo-first recovery, crop, offscreen edits and custom framing survive review", async ({
  page,
  request,
}, info) => {
  const refs: Asset[] = [];
  const files = await portraits();
  for (const [i, role] of ["pose", "character"].entries()) {
    const res = await request.post("/api/v1/assets", {
      headers: { origin },
      multipart: {
        role,
        name: "Framing " + info.project.name + " " + role,
        file: { name: "image.png", mimeType: "image/png", buffer: files[i] },
      },
    });
    expect(res.ok()).toBeTruthy();
    refs.push(await res.json());
  }
  const [source, person] = refs;
  const hash = createHash("sha256")
    .update(await (await request.get(source.imageUrl)).body())
    .digest("hex");
  const joints = Array(33).fill(null);
  joints[0] = { x: 0.5, y: 0.5, confidence: 0.99 };
  let attempts = 0;
  await page.route("**/api/v1/pose/extract", async (r) => {
    attempts++;
    if (attempts === 1)
      return r.fulfill({ status: 503, json: { message: "Try again" } });
    await r.fulfill({
      json: {
        width: 48,
        height: 64,
        origin: {
          kind: "photo",
          hash,
          assetId: source.id,
          detectorRevision: "fixture",
        },
        candidates: attempts === 2 ? [] : [{ id: crypto.randomUUID(), joints }],
        warnings: [],
      },
    });
  });
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const shot = dialog.getByRole("group", { name: "Shot", exact: true }),
    inspect = dialog.getByRole("group", { name: "Inspect", exact: true });
  const photo = shot.locator("image");
  await click("Pose");
  await click("From photo…");
  await click(source.name + " · Pose photo");
  await click("Retry");
  await expect(photo).toHaveAttribute("href", source.imageUrl);
  await expect(dialog.getByRole("button", { name: "Use pose" })).toBeDisabled();
  await click("Mark joints on photo");
  const board = page.getByLabel("Mark joints on full photo");
  const boundsPhoto = await board.boundingBox();
  const pin = async (x: number, y: number) => {
    const position = { x: x * boundsPhoto!.width, y: y * boundsPhoto!.height };
    if (info.project.name === "phone") await board.tap({ position });
    else await board.click({ position });
  };
  const marks = board.locator("[data-pin]");
  const tools = page.getByRole("group", { name: "Choose a joint" });
  const pick = async (name: string) =>
    tools.getByRole("button", { name, exact: true }).click();
  await expect(board.locator("line, path, circle")).toHaveCount(0);
  await pin(0.5, 0.5);
  await expect(marks).toHaveCount(0);
  await pick("Left shoulder");
  await pin(0.64, 0.28);
  await expect(tools.locator('[aria-pressed="true"]')).toHaveCount(0);
  await pin(0.36, 0.28);
  await expect(marks).toHaveCount(1);
  await pick("Right hip");
  await pin(0.64, 0.28);
  await expect(marks).toHaveCount(1);
  const first = board.locator('[data-pin="11"]');
  const initialX = Number(await first.getAttribute("cx"));
  const center = (await first.boundingBox())!;
  const startX = center.x + center.width / 2,
    startY = center.y + center.height / 2;
  if (info.project.use.hasTouch) {
    const client = await page.context().newCDPSession(page);
    for (const [type, dx] of [
      ["touchStart", 0],
      ["touchMove", 16],
      ["touchEnd", 0],
    ] as const)
      await client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: startX + dx, y: startY }],
      });
  } else {
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 2, startY);
    await page.mouse.up();
  }
  await expect
    .poll(async () => Number(await first.getAttribute("cx")))
    .toBeGreaterThan(initialX);
  await expect(marks).toHaveCount(1);
  await pick("Right shoulder");
  await pin(0.36, 0.28);
  await pick("Left hip");
  await pin(0.6, 0.56);
  await pick("Right hip");
  await pin(0.4, 0.56);
  await expect(marks).toHaveCount(4);
  await expect(board.locator("line, path")).toHaveCount(0);
  await expect(board.locator("circle")).toHaveCount(4);
  await click("Apply fit");
  await expect(shot.locator('[data-joint="23"]')).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Fit joints", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await click("Pose joints");
  await shot.locator('[data-joint="23"]').press("ArrowDown");
  await click("Undo");
  await expect(
    page.getByRole("button", { name: "Pose joints", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await click("Undo");
  await click("Mark joints on photo");
  await page.keyboard.press("Escape");
  await expect(board).toHaveCount(0);
  await click("Add mannequin to this photo");
  await expect(dialog.getByLabel("Shot position")).toContainText(
    "X 256.00 · Y 256.00",
  );
  await click("Undo");
  await expect(
    dialog.getByRole("button", { name: "Add mannequin to this photo" }),
  ).toBeVisible();
  await click("Extract pose");
  await expect(
    shot.getByRole("button", { name: "A · Nose", exact: true }),
  ).toBeVisible();
  await click("Crop photo");
  const size = dialog.getByLabel("Crop size");
  const originalSize = await size.inputValue();
  await size.clear();
  await size.pressSequentially("20");
  const rect = dialog.locator(".pose-crop rect");
  const bounds = (await rect.boundingBox())!;
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  if (info.project.use.hasTouch) {
    const c = await page.context().newCDPSession(page);
    await c.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await c.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + 16, y: y + 16 }],
    });
    await c.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await c.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 16, y + 16);
    await page.mouse.up();
  }
  await expect(size).not.toBeFocused();
  await expect(size).toHaveValue("20");
  await expect(dialog.getByLabel("Crop left")).not.toHaveValue("0");
  await click("Undo");
  await expect(size).toHaveValue("20");
  await click("Undo");
  await expect(size).toHaveValue(originalSize);
  await size.selectText();
  await size.pressSequentially("16");
  await size.press("Enter");
  await click("Undo");
  await expect(size).toHaveValue(originalSize);
  await size.fill("16");
  await dialog.getByLabel("Crop left").fill("16");
  await dialog.getByLabel("Crop top").fill("24");
  await click("Done cropping");
  await dialog
    .getByRole("combobox", { name: "Move", exact: true })
    .selectOption("15");
  await expect(dialog.getByLabel("Shot position")).toContainText(
    "Outside shot",
  );
  await click("Focus");
  await expect(
    inspect.getByRole("button", { name: /A · Left wrist/ }),
  ).toBeVisible();
  await click("Bend right");
  await click("Depth nearer");
  await click("Flip bend");
  await click("Undo");
  await click("Fit all");
  const checkbox = (name: string) =>
    dialog.getByRole("checkbox", { name, exact: true });
  await checkbox("Skeleton").uncheck();
  await expect(shot.getByRole("button")).toHaveCount(0);
  await expect(checkbox("Mannequin")).toBeChecked();
  await checkbox("Mannequin").uncheck();
  await click("Add sphere");
  const width = dialog
    .locator(".solid-controls")
    .getByLabel("Width", { exact: true });
  await width.fill("0.35");
  await width.press("Enter");
  await expect(shot.locator("[data-solid]")).toBeVisible();
  await expect(inspect.locator("[data-solid]")).toBeVisible();
  await click("Shot closer");
  await click("Undo");
  await click("Undo");
  await click("Undo");
  await checkbox("Mannequin").check();
  await checkbox("Photo").uncheck();
  await expect(photo).toHaveCount(0);
  await checkbox("Photo").check();
  await checkbox("Skeleton").check();
  await click("Use custom shot");
  await expect(photo).toHaveCount(0);
  await click("Undo");
  await expect(photo).toHaveCount(1);
  await click("Use custom shot");
  await click(person.name);
  await click("Use pose");
  await click("Edit pose");
  await expect(photo).toHaveCount(0);
  await click("Match photo");
  await click("Crop photo");
  for (const [label, n] of [
    ["size", 16],
    ["left", 16],
    ["top", 24],
  ] as const)
    await expect(dialog.getByLabel("Crop " + label)).toHaveValue(String(n));
  await click("Done cropping");
  await click("Undo");
  await click("Use pose");
  const wait = page.waitForResponse((r) => r.url().endsWith("/preview"));
  await click("Review pose");
  const preview = await wait;
  expect(preview.ok()).toBeTruthy();
  const mapped = preview.request().postDataJSON().draft.mapped;
  expect(mapped.scene.camera.mode).toBe("custom");
  expect(mapped.scene.photoCrop).toEqual({ left: 16, top: 24, size: 16 });
  await page.getByLabel("Approve this frame and prompt").check();
  await click("Generate pose (1)");
  await expect(page.locator(".photo")).toHaveCount(1, { timeout: 15000 });
  await click("Result options");
  await page.getByLabel("Compare", { exact: true }).selectOption("overlay");
  await expect(page.locator(".comparison svg line").first()).toBeVisible();
  await expect(page.locator(".comparison svg image")).toHaveCount(0);
});

test("inspection gestures stay local, and cancelling a joint gesture preserves the draft", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Pose");
  const dialog = page.getByRole("dialog");
  const inspect = dialog.getByRole("group", { name: "Inspect", exact: true });
  const position = dialog.getByLabel("Shot position");
  await expect(
    dialog.getByRole("button", { name: "Use custom shot" }),
  ).toBeEnabled();
  await inspect.scrollIntoViewIfNeeded();
  const wrist = inspect.getByRole("button", { name: /A · Left wrist/ });
  const x = async () => (await wrist.boundingBox())!.x;
  const initial = await position.innerText(),
    before = await x(),
    viewport = (await inspect.boundingBox())!;
  const sx = viewport.x + viewport.width * 0.18,
    sy = viewport.y + viewport.height * 0.18;
  if (info.project.name === "phone") {
    const c = await page.context().newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      points: number[][],
    ) =>
      c.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    const box = (await wrist.boundingBox())!,
      wx = box.x + box.width / 2,
      wy = box.y + box.height / 2;
    await touch("touchStart", [[wx, wy]]);
    await touch("touchMove", [[wx - 25, wy]]);
    await touch("touchCancel", []);
    await expect.poll(x).toBeCloseTo(before, 1);
    await touch("touchStart", [[wx, wy]]);
    await touch("touchMove", [[wx - 10, wy]]);
    await touch("touchStart", [
      [wx - 10, wy],
      [sx, sy],
    ]);
    await touch("touchMove", [
      [wx + 10, wy],
      [sx - 10, sy - 10],
    ]);
    await touch("touchEnd", []);
  } else {
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 30, sy + 15, { steps: 3 });
    await page.mouse.up();
    await page.mouse.down({ button: "right" });
    await page.mouse.move(sx + 55, sy + 22);
    await page.mouse.up({ button: "right" });
    await page.mouse.wheel(0, -60);
  }
  await expect
    .poll(async () => Math.abs((await x()) - before))
    .toBeGreaterThan(1);
  await expect(position).toHaveText(initial);
  await expect(
    dialog.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
  await click("Use custom shot");
  await expect(position).not.toHaveText(initial);
  await click("Undo");
  await expect(position).toHaveText(initial);
  await dialog.locator("canvas").dispatchEvent("webglcontextlost");
  await expect(dialog.getByText(/Shading unavailable/)).toBeVisible();
  await click("Nudge ←");
  await expect(position).not.toHaveText(initial);
  await click("Add cube");
  await expect(inspect.locator("path").first()).toBeVisible();
  await click("Undo");
  await click("Retry shading");
  await expect(
    dialog.getByRole("button", { name: "Use custom shot" }),
  ).toBeEnabled();
  await expect(dialog.getByText(/Shading unavailable/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("edit, drag, assemble and approve a named pose object", async ({
  page,
  request,
}, info) => {
  const name = "Juniper " + info.project.name;
  const response = await request.post("/api/v1/assets", {
    headers: { origin },
    multipart: {
      role: "character",
      name,
      file: {
        name: "model.png",
        mimeType: "image/png",
        buffer: (await portraits())[0],
      },
    },
  });
  expect(response.ok()).toBe(true);
  await page.goto("/#/studio");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Pose");
  const dialog = page.getByRole("dialog"),
    fields = dialog.locator(".solid-controls");
  const input = (name: string) => fields.getByLabel(name, { exact: true });
  const set = async (name: string, value: string) => {
    await input(name).fill(value);
    await input(name).press("Enter");
  };
  await click(name);
  await click("Add cube");
  await set("Width", "0");
  await click("Shot closer");
  await expect(input("Width")).toHaveValue("0");
  await expect(fields.getByRole("alert")).toBeVisible();
  await click("Nudge ←");
  await expect(fields.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Use pose" })).toBeEnabled();
  await click("Undo");
  await click("Add cylinder");
  await set("Height", "0.4");
  await set("Rotate Z", "90");
  const handle = dialog
    .getByRole("group", { name: "Shot", exact: true })
    .locator("[data-solid]");
  const before = await input("Position X").inputValue();
  await input("Height").fill("0.55");
  await handle.scrollIntoViewIfNeeded();
  const rect = (await handle.boundingBox())!,
    x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  if (info.project.name === "phone") {
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + 25, y }],
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 25, y);
    await page.mouse.up();
  }
  await expect(input("Height")).toHaveValue("0.55");
  await expect(input("Position X")).not.toHaveValue(before);
  await click("Undo");
  await fields.getByRole("button", { name: /Cylinder 1/ }).click();
  await expect(input("Height")).toHaveValue("0.55");
  await expect(input("Position X")).toHaveValue(before);
  await set("Scale all", "1.5");
  await expect(input("Height")).toHaveValue("0.825");
  await expect(input("Width")).toHaveValue("0.3");
  await set("Position X", "0.45");
  await set("Position Y", "0.18");
  await input("Group Cube 1").check();
  await input("Group Cylinder 1").check();
  await click("Group");
  await input("Group label").fill("gun");
  await click("Confirm group");
  await set("Rotate Y", "15");
  await set("Scale all", "1.5");
  await click("Undo");
  await fields.getByText("2 parts").click();
  await click("Cylinder 1");
  await set("Depth", "0.25");
  await click("Ungroup");
  await click("Undo");
  await click("Use pose");
  const review = async () => {
    const wait = page.waitForResponse((r) => r.url().endsWith("/preview"));
    await click("Review pose");
    const result = await wait;
    expect(result.ok()).toBe(true);
    return result.json();
  };
  const first = await review();
  expect(first.effectivePrompts[0].match(/"gun"/g)).toHaveLength(1);
  await page.getByLabel("Approve this frame and prompt").check();
  await click("Edit pose");
  await fields.getByRole("button", { name: /gun/ }).click();
  await set("Object label", "prop");
  await click("Use pose");
  await expect(page.getByAltText("Prepared pose frame")).toHaveCount(0);
  const second = await review();
  expect(second.mapped.png).toBe(first.mapped.png);
  expect(second.digest).not.toBe(first.digest);
  await expect(
    page.getByLabel("Approve this frame and prompt"),
  ).not.toBeChecked();
});

test("save a manual scene without portraits, reopen, resolve a conflict and restore", async ({
  page,
  request,
}, info) => {
  const title = "Body " + info.project.name;
  await page.goto("/#/library?tab=poses");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("+ New pose");
  await click("Move body");
  const shot = page.getByRole("group", { name: "Shot", exact: true });
  const root = shot.getByLabel("A · Body root");
  await root.scrollIntoViewIfNeeded();
  const box = (await root.boundingBox())!;
  const before = await root.getAttribute("d");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 5);
  await page.mouse.up();
  await expect(root).not.toHaveAttribute("d", before!);
  await click("Undo");
  await expect(root).toHaveAttribute("d", before!);
  await click("Pose joints");
  await click("Add cube");
  await page.getByLabel("Pose name").fill(title);
  await click("Save to Library");
  await expect(page.getByText(/Saved to Library/)).toBeVisible();
  await click("Close");
  await page.goto("/#/library?tab=poses");
  await page.reload();
  const card = page.locator("article").filter({ hasText: title });
  const action = (name: string) =>
    card.getByRole("button", { name, exact: true }).click();
  await action("Edit pose");
  page.once("dialog", (d) => d.accept());
  await click("Start blank");
  await click("Undo");
  await expect(page.getByLabel("Pose name")).toHaveValue(title);
  await expect(
    page.getByRole("button", { name: "Update saved pose" }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Group Cube 1" }),
  ).toBeVisible();
  const poses = await (await request.get("/api/v1/poses")).json();
  const item = poses.find((p: { name: string }) => p.name === title);
  expect(item.scene.objects).toHaveLength(1);
  expect(item.bindings).toBeUndefined();
  expect(
    (
      await request.patch("/api/v1/poses/" + item.id, {
        headers: { origin },
        data: { revision: 1, name: title + " revised" },
      })
    ).ok(),
  ).toBeTruthy();
  await click("Nudge ↑");
  await click("Update saved pose");
  await expect(page.getByText(/changed elsewhere/)).toBeVisible();
  await page.getByLabel("Pose name").fill("Copy " + info.project.name);
  await click("Save as copy");
  await expect(page.getByText(/Saved to Library/)).toBeVisible();
  await click("Close");
  await page.goto("/#/library?tab=poses");
  await action("Archive");
  await expect(card).toHaveCount(0);
  await click("Archived");
  await action("Restore");
  await click("Archived");
  await action("Use in Create");
  await expect(
    page.getByRole("button", { name: "Save to Library" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Use pose", exact: true }),
  ).toBeDisabled();
});

test("a lost update and failed reconciliation can be retried without a duplicate", async ({
  page,
  request,
}, info) => {
  const name = "Recover " + info.project.name;
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto("/#/library?tab=poses");
  await click("+ New pose");
  await page.getByLabel("Pose name").fill(name);
  await click("Save to Library");
  await expect(page.getByText(/Saved to Library/)).toBeVisible();
  await click("Nudge ↑");
  await page.route(
    "**/api/v1/poses/*",
    async (route) => {
      expect((await route.fetch()).ok()).toBeTruthy();
      await route.abort();
    },
    { times: 1 },
  );
  await page.route("**/api/v1/poses", (route) => route.abort(), { times: 1 });
  await click("Update saved pose");
  await expect(page.getByText(/Failed to fetch/)).toBeVisible();
  await click("Update saved pose");
  await expect(page.getByText(/Saved to Library/)).toBeVisible();
  const items = await (await request.get("/api/v1/poses")).json();
  expect(items.filter((p: { name: string }) => p.name === name)).toMatchObject([
    { revision: 2 },
  ]);
});
