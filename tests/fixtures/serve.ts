import { origin, port } from "../fixtureOrigin.js";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeVisionConfig } from "./profiles.js";
import { Store } from "../../apps/server/src/store.js";
import { base, turbo, type QualifiedProfile } from "@genny/contracts";
import { Queue } from "../../apps/server/src/queue.js";
import {
  type Profile,
  Profiles,
} from "../../apps/server/src/inference/profiles.js";
import { events } from "../../apps/server/src/events.js";
import { routes } from "../../apps/server/src/routes.js";
const root = mkdtempSync(join(tmpdir(), "genny-test-"));
const store = new Store(root),
  stream = events();
// Test-only catalog. Exercise switching from a generation-only profile to
// base editing without requiring a live GPU or changing host service state.
class StudioProfiles extends Profiles {
  override async select(
    model: string,
    count: number,
    force = false,
  ): Promise<Profile> {
    if (model !== turbo || count > 1) return super.select(model, count, force);
    const p = await super.select(base, count, force);
    return {
      ...p,
      ...(count ? { source: { width: 512, height: 512 } } : {}),
      model: turbo,
      id: "6864f6eb-382c-4e3a-914b-bb160aaa641c",
      revision: "e".repeat(64),
      env: { ...p.env, OP_TURBO_MODEL_ROOT: root },
      settings: { ...p.settings, steps: 8 },
    };
  }
  override async list(): Promise<QualifiedProfile[]> {
    const { id, revision, settings } = await this.select(turbo, 0);
    const rows = await super.list();
    return [
      ...rows,
      {
        ...rows.find((r) => r.count === 1)!,
        model: turbo,
        id,
        revision,
        settings,
      },
      {
        ...rows.find((r) => r.count === 0)!,
        model: turbo,
        id,
        revision,
        settings,
      },
    ];
  }
}
const queue = new Queue(
  store,
  new StudioProfiles(makeVisionConfig(root)),
  stream.publish,
  () => process.exit(1),
);
const app = routes(queue, stream, "fixture", origin);
app.post("/fixture/fail-once", async () => {
  writeFileSync(join(root, "mode"), "fail-once");
  return { ok: true };
});
app.post("/fixture/pause", async () => {
  writeFileSync(join(root, "paused"), "");
  return { ok: true };
});
app.post("/fixture/resume", async () => {
  rmSync(join(root, "paused"), { force: true });
  return { ok: true };
});
await app.listen({ host: "127.0.0.1", port });
setInterval(() => void queue.tick(), 50);
process.once("SIGTERM", () => {
  rmSync(root, { recursive: true, force: true });
  process.exit();
});
