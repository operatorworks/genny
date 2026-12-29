import { origin } from "../fixtureOrigin.js";
import { expect, test } from "@playwright/test";
import { Batch } from "@genny/contracts";
import sharp from "sharp";

test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });

test("a profile matches manual selections, allows outfit swaps and rejects stale defaults atomically", async ({
  page,
  request,
}, info) => {
  const headers = { origin };
  const name = "Traveler " + info.project.name;
  const buffer = await sharp({
    create: { width: 12, height: 14, channels: 3, background: "orange" },
  })
    .png()
    .toBuffer();
  async function asset(role: string) {
    const res = await request.post("/api/v1/assets", {
      headers,
      multipart: {
        role,
        name: name + " " + role,
        file: { name: "reference.png", mimeType: "image/png", buffer },
      },
    });
    expect(res.ok()).toBeTruthy();
    return res.json();
  }
  const person = await asset("character");
  const coat = await asset("outfit");
  const saved = await request.post("/api/v1/prompts", {
    headers,
    data: {
      role: "outfit",
      name: name + " jacket",
      text: "A blue wool jacket",
    },
  });
  expect(saved.ok()).toBeTruthy();
  const jacket = await saved.json();
  await page.goto("/#/library");
  await page.getByRole("button", { name: "Manage references" }).click();
  await page.getByText("Character profiles", { exact: true }).click();
  await page.getByLabel("Profile name").fill(name);
  await page.locator('select[name="character"]').selectOption(person.id);
  await page.locator('select[name="outfit"]').selectOption(coat.id);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(
    page.locator("details .row").filter({ hasText: name }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("link", { name: "Create", exact: true }).click();
  const main = page.getByRole("textbox", { name: "Prompt", exact: true });
  const preset = page.getByRole("combobox", { name: "Character profile" });
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await main.fill("A winter day");
  await preset.selectOption({ label: name });
  const chips = page.locator("aside .chip");
  await expect(chips).toHaveCount(2);
  async function generate() {
    const accepted = page.waitForResponse(
      (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Generate 4" }).click();
    return Batch.parse(await (await accepted).json());
  }
  const profile = await generate();
  expect(
    profile.snapshot.inputs.map((i) => i.kind === "asset" && i.asset.id),
  ).toEqual([person.id, coat.id]);
  await page.getByRole("button", { name: "New +", exact: true }).click();
  await main.fill("A winter day");
  const add = (label: string) =>
    page.getByRole("button", { name: "Add " + label, exact: true }).click();
  await add("character " + person.name);
  await add("outfit " + coat.name);
  const manual = await generate();
  expect(manual.snapshot.draft).toEqual(profile.snapshot.draft);
  expect(manual.snapshot.text).toEqual(profile.snapshot.text);
  page.once("dialog", (dialog) => dialog.accept());
  await add("saved prompt " + jacket.name);
  await expect(chips.first()).toContainText(jacket.name);
  page.once("dialog", (dialog) => dialog.accept());
  await add("outfit " + coat.name);
  await expect(chips).toHaveCount(2);
  await expect(chips.last()).toContainText(coat.name);
  expect(
    (
      await request.patch("/api/v1/assets/" + coat.id, {
        headers,
        data: { archived: true },
      })
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  await main.fill("Do not change");
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await preset.selectOption({ label: name });
  await expect(
    page.getByText(/Replace unavailable members: outfit/),
  ).toBeVisible();
  await expect(chips).toHaveCount(0);
  await expect(main).toHaveValue("Do not change");
});
