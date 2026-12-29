import sharp from "sharp";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, vi } from "vitest";
import { Batch, Command, Preview, turbo } from "@genny/contracts";
import { Store } from "../../apps/server/src/store.js";
import { Queue } from "../../apps/server/src/queue.js";
import { routes } from "../../apps/server/src/routes.js";
import { events } from "../../apps/server/src/events.js";
import { saveAsset } from "../../apps/server/src/assets.js";
import { EditProfiles, makeConfig } from "../fixtures/profiles.js";
import { scene, portraits } from "../fixtures/scene.js";

test.each([2, 3])(
  "approved scratch board reaches one real protocol request for %i people",
  async (count) => {
    const root = mkdtempSync(join(tmpdir(), "mapped-"));
    const store = new Store(root),
      profiles = new EditProfiles(makeConfig(root));
    const q = new Queue(
      store,
      profiles,
      () => {},
      () => {
        throw Error();
      },
    );
    const origin = "https://studio.test",
      app = routes(q, events(), "owner", origin, false);
    const headers = {
      origin,
      "x-genny-owner": "owner",
      "idempotency-key": "proof",
    };
    const post = (path: string, payload: object) =>
      app.inject({ method: "POST", url: "/api/v1/" + path, headers, payload });
    try {
      const layout = scene(512, 512, count),
        photos = await portraits();
      const bindings: import("@genny/contracts").Mapped["bindings"] = [];
      for (const [i, f] of layout.figures.entries())
        bindings.push({
          figureId: f.id,
          characterAssetId: (
            await saveAsset(store, photos[i], f.label, "character")
          ).id,
          overrides: i ? undefined : { hair: "silver" },
        });
      const command = {
        kind: "grid",
        draft: {
          model: turbo,
          character: [],
          pose: [],
          scene: [],
          savedPromptIds: [],
          freeText: "Hold hands",
          mapped: { scene: layout, bindings },
        },
      };
      expect(
        Command.safeParse({
          ...command,
          draft: {
            ...command.draft,
            character: [bindings[0].characterAssetId],
          },
        }).success,
      ).toBe(false);
      expect(
        Command.safeParse({
          ...command,
          draft: {
            ...command.draft,
            mapped: { scene: layout, bindings: bindings.slice(1) },
          },
        }).success,
      ).toBe(false);
      if (count === 2) {
        const rotated = await sharp(photos[2])
          .withMetadata({ orientation: 6 })
          .jpeg()
          .toBuffer();
        const asset = await saveAsset(store, rotated, "donor", "pose");
        expect([asset.width, asset.height]).toEqual([64, 48]);
        const photoScene = {
          ...layout,
          width: 64,
          height: 48,
          origin: {
            kind: "photo",
            assetId: asset.id,
            hash: store.input(asset.id).hash,
            detectorRevision: "manual-v1",
          },
        };
        const preview = async () =>
          post("preview", {
            ...command,
            draft: {
              ...command.draft,
              mapped: { scene: photoScene, bindings },
            },
          });
        const result = Preview.parse((await preview()).json());
        expect(result.mapped?.targets[0].points[15]).toEqual([
          256,
          64 + 0.45 * 384,
        ]);
        photoScene.width = 48;
        expect((await preview()).statusCode).toBe(409);
      }
      const profile = await profiles.select(turbo, 1);
      const selection = vi.spyOn(profiles, "select");
      selection.mockResolvedValueOnce({ ...profile, count: 0 });
      expect((await post("preview", command)).statusCode).toBe(409);
      selection.mockResolvedValueOnce({ ...profile, maxBytes: 1 });
      expect((await post("preview", command)).statusCode).toBe(422);
      selection.mockResolvedValueOnce({ ...profile, maxPromptBytes: 300 });
      expect(
        (
          await post("preview", {
            ...command,
            draft: { ...command.draft, freeText: "🌱".repeat(100) },
          })
        ).statusCode,
      ).toBe(422);
      selection.mockRestore();
      const p = Preview.parse((await post("preview", command)).json());
      expect(p.effectivePrompts).toHaveLength(1);
      expect(p.effectivePrompts[0]).toMatch(
        /ONLY A .*left wearing red.*hair = silver\.\nKeep B .*green/,
      );
      expect(store.db.prepare("SELECT count(*) n FROM blobs").get()?.n).toBe(3);
      const body = {
        command,
        directives: [],
        expectedRevision: p.revision,
        digest: p.digest,
      };
      expect(
        (await post("batches", { ...body, expectedRevision: "0".repeat(64) }))
          .statusCode,
      ).toBe(409);
      const swapped = bindings.map(({ figureId }, i) => ({
        ...bindings[(i + 1) % count],
        figureId,
      }));
      const changed = {
        ...command,
        draft: {
          ...command.draft,
          mapped: { scene: layout, bindings: swapped },
        },
      };
      expect(
        (await post("batches", { ...body, command: changed })).statusCode,
      ).toBe(409);
      const swappedPreview = Preview.parse(
        (await post("preview", changed)).json(),
      );
      expect(swappedPreview.mapped?.preparedHash).not.toBe(
        p.mapped?.preparedHash,
      );
      expect(swappedPreview.effectivePrompts[0]).toContain(
        layout.figures.at(-1)!.label +
          " (the person on the right wearing red): hair = silver",
      );
      const b = Batch.parse((await post("batches", body)).json());
      expect((await post("batches", body)).json().id).toBe(b.id);
      expect(b.slots[0].attempts).toHaveLength(1);
      expect(
        store.db.prepare("SELECT asset,role FROM batch_inputs").get(),
      ).toMatchObject({ asset: null, role: "board" });
      expect(store.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      const image = await app.inject({
        url: "/api/v1/batches/" + b.id + "/inputs/0/image",
        headers,
      });
      expect(image.rawPayload.toString("base64")).toBe(p.mapped!.png);
      await q.tick();
      expect(store.batch(b.id).status).toBe("complete");
      expect(
        JSON.parse(readFileSync(join(root, "jobs.jsonl"), "utf8")),
      ).toMatchObject({
        model: turbo,
        action: "edit",
        hashes: [p.mapped!.preparedHash],
        prompt: p.effectivePrompts[0],
      });
      store.db.exec("UPDATE assets SET archived=1 WHERE role='character'");
      expect((await post("preview", command)).statusCode).toBe(409);
      const repeat = await q.preview({ kind: "reroll", batchId: b.id });
      expect(repeat.mapped).toEqual(p.mapped);
      expect(repeat.effectivePrompts).toEqual(p.effectivePrompts);
    } finally {
      await app.close();
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
