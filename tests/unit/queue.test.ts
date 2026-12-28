import { test, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base, Batch, type Command } from "@genny/contracts";
import { Queue } from "../../apps/server/src/queue.js";
import { Store } from "../../apps/server/src/store.js";
import { events } from "../../apps/server/src/events.js";
import { routes } from "../../apps/server/src/routes.js";
import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { makeConfig } from "../fixtures/profiles.js";

let root: string, store: Store, queue: Queue, app: ReturnType<typeof routes>;
const fatal = vi.fn();
const command: Command = {
  kind: "grid",
  draft: {
    model: base,
    freeText: "Snow",
    savedPromptIds: [],
    character: [],
    pose: [],
    scene: [],
  },
};
const headers = {
  "x-genny-owner": "owner",
  origin: "https://studio.test",
  "idempotency-key": "one",
};
const file = (path: string) => join(root, path);
const mode = (m: string) => writeFileSync(file("mode"), m);
const jobs = () =>
  readFileSync(file("jobs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
async function input() {
  const { revision, directives, digest } = await queue.preview(command);
  return { command, directives, digest, expectedRevision: revision };
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "queue-"));
  store = new Store(root);
  fatal.mockClear();
  queue = new Queue(
    store,
    new Profiles(makeConfig(root)),
    (event) => expect(store.batch(event.batchId).revision).toBe(event.revision),
    fatal,
  );
  app = routes(queue, events(), "owner", headers.origin, false);
});
afterEach(async () => {
  await app.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});
test("private reads and writes require proxy identity, reject foreign origins", async () => {
  for (const path of [
    "events",
    "assets/" + crypto.randomUUID() + "/image",
    "profiles",
    "batches",
  ]) {
    const url = "/api/v1/" + path;
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          url,
          headers: { ...headers, origin: "https://foreign.test" },
        })
      ).statusCode,
    ).toBe(403);
  }
  for (const origin of ["", "https://foreign.test"])
    expect(
      (
        await app.inject({
          url: "/api/v1/prompts",
          method: "POST",
          headers: { ...headers, origin },
          payload: { name: "test", text: "test" },
        })
      ).statusCode,
    ).toBe(403);
  const response = await app.inject({ url: "/api/v1/profiles", headers });
  expect(response.body).not.toContain(root);
  expect(response.headers["cache-control"]).toContain("no-store");
});
test("preview does not start jobs, duplicate POST races converge, prompt bytes match", async () => {
  const preview = await queue.preview(command);
  expect(existsSync(file("jobs.jsonl"))).toBe(false);
  expect(store.page("batches").items).toEqual([]);
  const payload = {
    command,
    directives: preview.directives,
    digest: preview.digest,
    expectedRevision: preview.revision,
  };
  const post = () =>
    app.inject({ url: "/api/v1/batches", method: "POST", headers, payload });
  const [a, b] = await Promise.all([post(), post()]);
  expect([a.statusCode, b.statusCode]).toEqual([202, 202]);
  expect(a.json()).toEqual(b.json());
  expect(store.page("batches").items).toHaveLength(1);
  const batch = Batch.parse(a.json());
  expect(Batch.safeParse({ ...batch, slots: [] }).success).toBe(false);
  await Promise.all([queue.tick(), queue.tick()]);
  expect(jobs().map((j) => j.prompt)).toEqual([preview.effectivePrompts[0]]);
  payload.expectedRevision = "f".repeat(64);
  expect((await post()).statusCode).toBe(409);
  expect(fatal).not.toHaveBeenCalled();
});
test("withdrawn profile blocks submission and launch, existing key still replays", async () => {
  const payload = await input(),
    batch = await queue.submit("one", payload);
  writeFileSync(file("1/describe.json"), "{}");
  await expect(queue.submit("two", payload)).rejects.toMatchObject({
    status: 409,
  });
  expect((await queue.submit("one", payload)).id).toBe(batch.id);
  await queue.tick();
  expect(store.batch(batch.id).slots[0].attempts[0].reason).toBe(
    "revalidation",
  );
  expect(existsSync(file("jobs.jsonl"))).toBe(false);
});
test("global and cross-root fault pauses, busy backoff and persisted model cooldown", async () => {
  const batch = await queue.submit("one", await input());
  for (const path of [
    "paused",
    "5/admissions-suspended",
    "8/qualified-images/" + base + ".fault",
  ]) {
    writeFileSync(file(path), "");
    await queue.tick();
    rmSync(file(path));
    expect(existsSync(file("jobs.jsonl"))).toBe(false);
  }
  mode("busy");
  await queue.tick();
  expect(store.batch(batch.id).slots[0].attempts[0].reason).toBe("busy");
  mode("oom");
  await queue.tick();
  await queue.tick();
  expect(jobs()).toHaveLength(2);
  expect(
    Number(store.db.prepare("SELECT until_time FROM pauses").get()!.until_time),
  ).toBeGreaterThan(Date.now() + 55000);
});
test("partial results remain usable and concurrent retry appends only once", async () => {
  const batch = await queue.submit("one", await input());
  mode("invalid");
  await queue.tick();
  mode("");
  for (let i = 0; i < 3; i++) await queue.tick();
  expect(store.batch(batch.id).status).toBe("partial");
  await expect(queue.retry("retry", batch.id, 1)).rejects.toMatchObject({
    status: 409,
  });
  await Promise.all([
    queue.retry("r", batch.id, 0),
    queue.retry("r", batch.id, 0),
  ]);
  await expect(queue.retry("r2", batch.id, 0)).rejects.toMatchObject({
    status: 409,
  });
  await queue.tick();
  expect(store.batch(batch.id).status).toBe("complete");
  expect(jobs()[4].prompt).toBe(jobs()[0].prompt);
});
test("killed worker stops dispatch, restart interrupts only stranded slot", async () => {
  const batch = await queue.submit("one", await input());
  mode("signal");
  await queue.tick();
  await queue.tick();
  expect(fatal).toHaveBeenCalledOnce();
  expect(jobs()).toHaveLength(1);
  store.close();
  store = new Store(root);
  const restarted = new Queue(
    store,
    new Profiles(file("profiles.json")),
    () => {},
    fatal,
  );
  restarted.recover();
  expect(store.batch(batch.id).slots[0].attempts[0].state).toBe("interrupted");
  mode("");
  await restarted.tick();
  expect(jobs()[1].prompt).toBe(batch.slots[1].attempts[0].effectivePrompt);
});
