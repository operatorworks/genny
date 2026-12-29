import { test, expect } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { turbo } from "@genny/contracts";
import { Store } from "../../apps/server/src/store.js";
import { Queue } from "../../apps/server/src/queue.js";
import { events } from "../../apps/server/src/events.js";
import { routes } from "../../apps/server/src/routes.js";
import { saveAsset } from "../../apps/server/src/assets.js";
import { EditProfiles, makeConfig } from "../fixtures/profiles.js";
import { scene, portraits } from "../fixtures/scene.js";
// @ts-expect-error standalone Node harness
import { run, score } from "../heretic-binding.mjs";
// @ts-expect-error shared private journal
import { read, write } from "../benchmark/protocol.mjs";

test("blind trial freezes 22 arms, survives lost acknowledgement and fails a missing contact", async () => {
  const root = mkdtempSync(realpathSync(tmpdir()) + "/binding-"),
    data = join(root, "data"),
    file = join(root, "fixtures");
  const store = new Store(data),
    profiles = new EditProfiles(makeConfig(root));
  const queue = new Queue(
    store,
    profiles,
    () => {},
    () => {
      throw Error();
    },
  );
  const origin = "https://proof.test",
    app = routes(queue, events(), "owner", origin, false);
  try {
    const ids: string[] = [];
    for (const photo of await portraits())
      ids.push((await saveAsset(store, photo, "photo", "character")).id);
    const p = await profiles.select(turbo, 1),
      editReport = "a".repeat(64);
    const scenes = Array.from({ length: 6 }, (_, i) => {
      const layout = scene(512, 512, i < 3 ? 2 : 3);
      layout.figures[0].joints[13]!.x = 0.2 + i * 0.05;
      return {
        contacts: [
          [0, 15],
          [1, 15],
        ],
        command: {
          kind: "grid",
          draft: {
            model: turbo,
            character: [],
            pose: [],
            scene: [],
            freeText: "Join hands",
            savedPromptIds: [],
            mapped: {
              scene: layout,
              bindings: layout.figures.map((f, j) => ({
                figureId: f.id,
                characterAssetId: ids[j],
              })),
            },
          },
        },
      };
    });
    write(file, {
      scenes,
      changes: {
        face: "smile",
        hair: "silver",
        body: "athletic",
        outfit: "suit",
      },
      profileId: p.id,
      revision: p.revision,
      settings: p.settings,
      maxBytes: p.maxBytes,
      source: p.source,
      editReport,
      budgetMs: 60000,
    });
    const env = {
      GENNY_ORIGIN: origin,
      GENNY_DISPOSABLE_ORIGIN: origin,
      GENNY_ROLE_FIXTURES: file,
      GENNY_COOKIE: "test",
      GENNY_DATA: data,
      OP_SPARK_E2E: "1",
    };
    const monitor = {
      origin,
      data,
      workerPinned: true,
      baseCounts: true,
      exclusive: true,
      gpuLease: true,
      localExtraction: true,
      reserveGiB: 35,
      memoryGuard: false,
      memAvailableKiB: 40 * 1024 ** 2,
      textMasked: true,
      generateVerified: true,
      contained: true,
      editReport,
      revision: p.revision,
      endsAt: Date.now() + 120000,
    };
    let lost = true;
    const transport = async (
      url: string,
      init: {
        method: "POST" | "GET";
        headers: Record<string, string>;
        body?: string;
      },
    ) => {
      const r = await app.inject({
        url: new URL(url).pathname + new URL(url).search,
        headers: { ...init.headers, "x-genny-owner": "owner" },
        method: init.method,
        payload: init.body,
      });
      if (url.endsWith("/batches")) {
        if (lost) {
          lost = false;
          throw Error("lost");
        }
        await queue.tick();
      }
      write(file + ".window", { ...monitor, sampledAt: Date.now() });
      return new Response(new Uint8Array(r.rawPayload), {
        status: r.statusCode,
      });
    };
    write(file + ".window", { ...monitor, sampledAt: 0 });
    await expect(run(env, transport)).rejects.toThrow();
    write(file + ".window", { ...monitor, sampledAt: Date.now() });
    await expect(run(env, transport)).rejects.toThrow("lost");
    await run(env, transport);
    expect(
      readFileSync(join(root, "jobs.jsonl"), "utf8").trim().split("\n"),
    ).toHaveLength(22);
    const dir = file + ".binding",
      order = read(dir + "/order"),
      records = read(dir + "/freeze");
    for (const { token, i } of order) {
      const path = dir + "/blind/" + token + ".json",
        row = read(path);
      const b = records[i].payload.command.draft.mapped.bindings;
      for (const [j, person] of row.people.entries())
        Object.assign(person, {
          points: row.targets[j],
          characterAssetId: b[j].characterAssetId,
          face: "preserved",
          hair: "preserved",
          body: "preserved",
          outfit: "preserved",
          ...b[j].overrides,
        });
      write(path, {
        ...row,
        count: b.length,
        contact: true,
        contactQuality: "natural",
        anatomy: true,
        limbs: true,
        clean: true,
        background: true,
      });
    }
    score(file);
    const path = dir + "/blind/" + order[0].token + ".json",
      row = read(path);
    for (const failure of [
      { anatomy: false },
      { contactQuality: "unnatural" },
      { contactQuality: "missing_or_misplaced" },
    ]) {
      write(path, { ...row, ...failure });
      expect(() => score(file)).toThrow();
    }
    row.people[0].points[15] = null;
    write(path, row);
    expect(() => score(file)).toThrow();
  } finally {
    await app.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
