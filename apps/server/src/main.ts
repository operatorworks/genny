import { DatabaseSync } from "node:sqlite";
import { isAbsolute, join } from "node:path";
import {
  lstatSync,
  unlinkSync,
  mkdirSync,
  chmodSync,
  realpathSync,
} from "node:fs";
import { routes, webRoot } from "./routes.js";
import { Store } from "./store.js";
import { memoryGuard } from "./inference/memory.js";
import { Queue } from "./queue.js";
import { Profiles } from "./inference/profiles.js";
import { events } from "./events.js";

process.umask(0o077);
function required(key: string) {
  const value = process.env["GENNY_" + key];
  if (!value) throw new Error("Missing GENNY_" + key);
  return value;
}
const owner = required("OWNER"),
  origin = required("ORIGIN"),
  root = required("DATA"),
  path = required("SOCKET"),
  config = required("PROFILES");
const timeout = Number(process.env.GENNY_TIMEOUT_MS ?? 900000);
if (
  ![path, root, config].every(isAbsolute) ||
  !origin.startsWith("https://") ||
  new URL(origin).origin !== origin ||
  !Number.isInteger(timeout) ||
  timeout <= 0 ||
  timeout > 2147483647
)
  throw new Error("Invalid deployment configuration");
mkdirSync(root, { recursive: true, mode: 0o700 });
if ((realpathSync(root) + "/").startsWith(realpathSync(webRoot) + "/"))
  throw new Error("Private data under web root");
const lease = new DatabaseSync(join(root, "owner.sqlite"));
lease.exec("BEGIN EXCLUSIVE");
const store = new Store(root),
  profiles = new Profiles(config),
  stream = events();
const queue = new Queue(
  store,
  profiles,
  stream.publish,
  () => process.exit(1),
  timeout,
  process.env.GENNY_RESERVE_GIB === undefined
    ? undefined
    : memoryGuard(Number(process.env.GENNY_RESERVE_GIB)),
);
queue.recover();
await profiles.list();
const app = routes(queue, stream, owner, origin);
// A SIGKILL leaves a stale socket. Only the lease holder may replace it.
if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
await app.listen({ path });
chmodSync(path, 0o660);
const timer = setInterval(() => void queue.tick(), 250);
async function shutdown() {
  queue.stop();
  clearInterval(timer);
  stream.close();
  await app.close();
  while (queue.active) await new Promise((resolve) => setTimeout(resolve, 100));
  store.close();
  lease.close();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
