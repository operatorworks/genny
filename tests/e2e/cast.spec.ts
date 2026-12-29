import { origin } from "../fixtureOrigin.js";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { Batch } from "@genny/contracts";
test.use({ extraHTTPHeaders: { "x-genny-owner": "fixture" } });

test("compose a group with text, then bind and move a single photo", async ({
  page,
  request,
}, info) => {
  const headers = { origin };
  const name = "Group test " + info.project.name;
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
  await page.goto("/#/studio");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const preview = page.locator(".prompt-preview");
  await page
    .locator("summary")
    .filter({ hasText: /^People/ })
    .click();
  await button("+ Add people").click();
  await expect(button("Generate 4")).toBeDisabled();
  await page
    .getByLabel("Left person", { exact: true })
    .fill("A man playing a guitar");
  await page.getByLabel("Right person", { exact: true }).fill("A woman waving");
  await page.getByText("More", { exact: true }).click();
  await button("Preview prompts").click();
  await expect(preview).toContainText("Count: exactly 2");
  await expect(preview).toContainText(/\d+ bytes remaining/);
  await expect(preview).not.toContainText("image 1 identity");
  const interaction = page.getByRole("combobox", {
    name: "Interaction",
    exact: true,
  });
  await interaction.selectOption("hands");
  await expect(button("+ Add middle person")).toHaveCount(0);
  await button("Preview prompts").click();
  await expect(preview).toContainText("clasped hands");
  await expect(preview).not.toContainText("visually separated");
  await page
    .locator("summary")
    .filter({ hasText: /^References/ })
    .click();
  await button("Add character " + name).click();
  const binding = page.getByLabel("Use " + name + " for");
  await binding.selectOption("1");
  await page
    .getByLabel("Distinctive features (optional)")
    .fill("round glasses");
  await interaction.selectOption("kiss");
  await button("Move right person earlier").click();
  await expect(binding).toHaveValue("0");
  await expect(interaction).toHaveValue("kiss");
  await button("Preview prompts").click();
  await expect(preview).toContainText("lips clearly touching");
  await expect(preview).toContainText("round glasses");
  await button("Move left person later").click();
  await interaction.selectOption("");
  await button("+ Add middle person").click();
  await expect(binding).toHaveValue("2");
  await page.getByLabel("Middle person", { exact: true }).fill("A man in blue");
  await button("Move right person earlier").click();
  await expect(binding).toHaveValue("1");
  await button("Preview prompts").click();
  await expect(preview).toContainText(
    "Person 2 (center, image 1 identity): A woman waving. Keep round glasses.",
  );
  const posted = page.waitForResponse(
    (r) => r.url().endsWith("/batches") && r.request().method() === "POST",
  );
  await button("Generate 4").click();
  const batch = Batch.parse(await (await posted).json());
  expect(batch.snapshot.draft.cast?.photoIndex).toBe(1);
  await page.getByRole("button", { name: "Result options" }).click();
  await expect(page.locator(".batch-prompt")).toContainText(
    "2 · Photo — A woman waving · round glasses",
  );
  await button("↻ Reroll 4").click();
  await expect(binding).toBeDisabled();
  await expect(button("Remove people")).toBeDisabled();
  await page.getByRole("button", { name: "Result options" }).click();
  page.once("dialog", (d) => d.accept());
  await button("Edit as draft").click();
  await expect(binding).toHaveValue("1");
  page.once("dialog", (d) => d.dismiss());
  await button("Remove").click();
  await expect(binding).toHaveValue("1");
  page.once("dialog", (d) => d.accept());
  await button("Remove").click();
  await expect(binding).toHaveCount(0);
  await button("Preview prompts").click();
  await expect(preview).toContainText("Person 2 (center): A woman waving.");
  await expect(preview).not.toContainText("round glasses");
  await expect(preview).not.toContainText("image 1 identity");
  page.once("dialog", (d) => d.accept());
  await button("Remove people").click();
  await expect(button("Generate 4")).toBeDisabled();
});
