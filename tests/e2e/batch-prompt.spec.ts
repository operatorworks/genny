import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { Batch } from "@genny/contracts";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });
test("recover, preview and remove a saved opening without losing the batch references", async ({
  page,
  request,
}, info) => {
  const headers = { origin: "http://127.0.0.1:4179" };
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
  await expect(page.locator(".batch-prompt p")).toHaveText(text);
  await expect(prompt).toHaveValue("");
  await click("Edit as draft");
  await expect(prompt).toHaveValue(text);
  await click("Clear prompt");
  await expect(prompt).toHaveValue("");
  await click("Preview prompts");
  const preview = page.locator(".prompt-preview");
  await expect(preview).toContainText(
    "Preserve the character identity from image 1",
  );
  await expect(preview).not.toContainText(text);
  await prompt.fill("A different opening");
  await expect(preview).toHaveCount(0);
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
