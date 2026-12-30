import { origin } from "../fixtureOrigin.js";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { Batch } from "@genny/contracts";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
test("recover, preview and remove a saved opening without losing the batch references", async ({
  page,
  request,
}, info) => {
  const headers = { origin };
  const name = "Prompt test " + info.project.name;
  const file = {
    name: "reference.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 12, height: 14, channels: 3, background: "red" },
    })
      .png()
      .toBuffer(),
  };
  const ref = await request.post("/api/v1/assets", {
    headers,
    multipart: { name, role: "character", file },
  });
  expect(ref.ok()).toBeTruthy();
  const { id } = await ref.json();
  const text = "Opening from the library " + info.project.name;
  const saved = await request.post("/api/v1/prompts", {
    headers,
    data: { name, text, role: "general" },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto("/#/studio");
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await click("Add character " + name);
  await click("Add saved prompt " + name);
  const prompt = page.getByLabel("Prompt", { exact: true });
  await expect(prompt).toHaveValue(text);
  const submit = async () => {
    const response = page.waitForResponse(
      (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
    );
    await click("Generate 4");
    return Batch.parse(await (await response).json());
  };
  const first = await submit();
  await page.reload();
  await page.getByRole("button", { name: "Result options" }).click();
  await expect(page.locator(".batch-prompt p")).toHaveText(text);
  await expect(prompt).toHaveValue("");
  await click("Edit as draft");
  await expect(prompt).toHaveValue(text);
  await click("Clear prompt");
  await expect(prompt).toHaveValue("");
  await page.getByText("More", { exact: true }).click();
  await click("Preview prompts");
  const preview = page.locator(".prompt-preview");
  await expect(preview).toContainText(
    "Preserve the character identity from image 1",
  );
  await expect(preview).not.toContainText(text);
  await prompt.fill("A different opening");
  await expect(preview).toHaveCount(0);
  await page.getByRole("button", { name: "Result options" }).click();
  page.once("dialog", (d) => d.accept());
  await click("Use without main prompt");
  await expect(prompt).toHaveValue("");
  const second = await submit();
  expect(second.snapshot.draft.character).toEqual([id]);
  expect(second.snapshot.prompts).toEqual([]);
  expect(
    second.slots.every((s) => !s.attempts[0].effectivePrompt.includes(text)),
  ).toBeTruthy();
  expect(
    (await (await request.get("/api/v1/batches/" + first.id)).json()).snapshot
      .text,
  ).toEqual(first.snapshot.text);
});

test("refresh a selected lighting preview and keep the editor during a remote archive", async ({
  page,
  request,
}, info) => {
  const name = "Preview lighting " + info.project.name;
  const headers = { origin };
  const created = await request.post("/api/v1/prompts", {
    headers,
    data: { name, role: "lighting", text: "Ink wash" },
  });
  const { id } = await created.json();
  await page.goto("/#/studio");
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await page.getByText("More", { exact: true }).click();
  await click("Add saved prompt " + name);
  await click("Preview prompts");
  const preview = page.locator(".prompt-preview");
  await expect(preview).toContainText("Ink wash");
  const drawer = page.getByRole("dialog", { name: "Browse library" });
  const card = drawer.getByRole("article").filter({ hasText: name });
  const editor = drawer.getByRole("form", { name: "Edit saved prompt" });
  const open = async () => {
    await click("Browse library");
    await drawer.locator('select[name="role"]').selectOption("prompt");
    await card.getByRole("button", { name: "Edit prompt" }).click();
  };
  await open();
  await editor.getByLabel("Prompt text").fill("Burnished copper");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(card).toContainText("Burnished copper");
  await click("Close");
  await expect(preview).toHaveCount(0);
  await click("Preview prompts");
  await expect(preview).toContainText("Burnished copper");
  const submitted = page.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await click("Generate 4");
  const batch = Batch.parse(await (await submitted).json());
  expect(batch.snapshot.text).toContain("Burnished copper");
  await open();
  await editor.getByLabel("Prompt text").fill("Unsaved");
  expect(
    (
      await request.patch("/api/v1/prompts/" + id, {
        headers,
        data: { archived: true },
      })
    ).ok(),
  ).toBeTruthy();
  await drawer
    .getByPlaceholder("Name", { exact: true })
    .fill("Trigger refresh " + info.project.name);
  await drawer.getByPlaceholder("Saved prompt").fill("Fresh text");
  await drawer
    .getByRole("button", { name: "Save prompt", exact: true })
    .click();
  await expect(
    drawer.getByText("Fresh text", { exact: true }).first(),
  ).toBeVisible();
  await expect(editor.getByLabel("Prompt text")).toHaveValue("Unsaved");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toHaveCount(0);
});
