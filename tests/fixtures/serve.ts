import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeConfig } from "./profiles.js";
import { Store } from "../../apps/server/src/store.js";
import { Queue } from "../../apps/server/src/queue.js";
import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { events } from "../../apps/server/src/events.js";
import { routes } from "../../apps/server/src/routes.js";
const root = mkdtempSync(join(tmpdir(), "genny-test-"));
const store = new Store(root),
  stream = events();
const queue = new Queue(
  store,
  new Profiles(makeConfig(root)),
  stream.publish,
  () => process.exit(1),
);
const app = routes(queue, stream, "fixture", "http://127.0.0.1:4179");
app.post("/fixture/fail-once", async () => {
  writeFileSync(join(root, "mode"), "fail-once");
  return { ok: true };
});
await app.listen({ host: "127.0.0.1", port: 4179 });
setInterval(() => void queue.tick(), 50);
process.once("SIGTERM", () => {
  rmSync(root, { recursive: true, force: true });
  process.exit();
});
