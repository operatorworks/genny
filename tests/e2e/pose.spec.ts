import { origin } from "../fixtureOrigin.js";
import { expect, test } from "@playwright/test";
import { Batch } from "@genny/contracts";
import { portraits } from "../fixtures/scene.js";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
test("pose assignments, review invalidation, approved frame and Repeat", async ({
  request,
  page,
}, info) => {
  const names = ["Fern", "Copper", "Azure"].map((n) => n + info.project.name);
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
  await page.locator("#main-prompt").fill("At a concert");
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
