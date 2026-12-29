import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { expect, test } from "vitest";
import { saveAsset } from "../../apps/server/src/assets.js";
import { events } from "../../apps/server/src/events.js";
import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { Queue } from "../../apps/server/src/queue.js";
import { routes } from "../../apps/server/src/routes.js";
import { Store } from "../../apps/server/src/store.js";
import { makeConfig } from "../fixtures/profiles.js";

test("prompt edits preserve provenance and reject stale or invalid writes", async () => {
  const root = mkdtempSync(join(tmpdir(), "prompt-edit-"));
  const store = new Store(root);
  const queue = new Queue(
    store,
    new Profiles(makeConfig(root)),
    () => {},
    () => {},
  );
  const headers = { origin: "https://studio.test", "x-genny-owner": "owner" };
  const app = routes(queue, events(), "owner", headers.origin, false);
  try {
    const png = await sharp({
      create: { width: 12, height: 16, channels: 3, background: "orange" },
    })
      .png()
      .toBuffer();
    const source = await saveAsset(store, png, "Reference", "prompt-reference");
    const prompt = store.prompt("Hair", "Long", "hair", source.id);
    store.patch("assets", source.id, { archived: true });
    const patch = (payload: Record<string, unknown>) =>
      app.inject({
        method: "PATCH",
        url: "/api/v1/prompts/" + prompt.id,
        headers,
        payload,
      });
    const edit = {
      name: " Bob ",
      text: " Short ",
      expectedName: prompt.name,
      expectedText: prompt.text,
    };
    for (const invalid of [
      { text: " " },
      { text: "x".repeat(2049) },
      { role: "body" },
      { archived: true },
      { sourceAssetId: source.id },
      { expectedText: undefined },
      { expectedName: undefined },
    ])
      expect((await patch({ ...edit, ...invalid })).statusCode).toBe(422);
    expect((await patch(edit)).json()).toEqual({
      ...prompt,
      name: "Bob",
      text: "Short",
    });
    expect((await patch({ ...edit, expectedName: "Bob" })).statusCode).toBe(
      409,
    );
    expect((await patch({ name: "New" })).statusCode).toBe(200);
    expect(
      (await patch({ ...edit, expectedName: "Bob", expectedText: "Short" }))
        .statusCode,
    ).toBe(409);
    expect((await patch({ archived: true })).statusCode).toBe(200);
    expect(
      (await patch({ ...edit, expectedName: "New", expectedText: "Short" }))
        .statusCode,
    ).toBe(409);
    expect(store.saved(prompt.id)).toEqual({
      ...prompt,
      name: "New",
      text: "Short",
      archived: true,
    });
  } finally {
    await app.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
