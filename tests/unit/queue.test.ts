import sharp from "sharp";
import { saveAsset } from "../../apps/server/src/assets.js";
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
    (event) => {
      if ("batchId" in event)
        expect(store.batch(event.batchId).revision).toBe(event.revision);
      else
        expect(queue.job("describe", event.taskId)).toMatchObject({
          revision: event.revision,
        });
    },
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
    "jobs",
    "jobs/describe/" + crypto.randomUUID(),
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
  const cfg = JSON.parse(readFileSync(file("profiles.json"), "utf8"));
  cfg.profiles[0].id = crypto.randomUUID();
  writeFileSync(file("profiles.json"), JSON.stringify(cfg));
  await expect(queue.submit("two", payload)).rejects.toMatchObject({
    status: 409,
  });
  expect((await queue.submit("one", payload)).id).toBe(batch.id);
  await queue.tick();
  expect(store.batch(batch.id).slots[0].attempts[0].reason).toBe("stale");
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
test("static studio assets remain private", async () => {
  const server = routes(queue, events(), "owner", headers.origin);
  try {
    const index = await server.inject({ url: "/", headers });
    expect(index.statusCode).toBe(200);
    const script = index.body.match(/src="([^"]+\.js)"/)![1];
    expect((await server.inject({ url: script })).statusCode).toBe(401);
    for (const response of [
      index,
      await server.inject({ url: script, headers }),
    ])
      expect(response.headers["cache-control"]).toBe("private, no-store");
  } finally {
    await server.close();
  }
});
test("transient unavailability defers a job without consuming busy retries", async () => {
  const payload = await input(),
    batch = await queue.submit("first", payload);
  writeFileSync(file("1/describe.json"), "{}");
  await expect(queue.submit("other", payload)).rejects.toMatchObject({
    status: 503,
  });
  await queue.tick();
  expect(store.batch(batch.id).slots[0].attempts[0]).toMatchObject({
    state: "queued",
    reason: "unavailable",
  });
  rmSync(file("1/describe.json"));
  store.db.exec("UPDATE attempts SET next_at=0");
  await queue.tick();
  expect(store.batch(batch.id).slots[0].outputId).toBeTruthy();
});
test("pause during staging prevents a start", async () => {
  const b = await queue.submit("grid", await input());
  const worker = new Queue(
    store,
    queue.profiles,
    () => writeFileSync(file("paused"), ""),
    fatal,
  );
  await worker.tick();
  expect(existsSync(file("jobs.jsonl"))).toBe(false);
  expect(store.batch(b.id).slots[0].attempts[0].state).toBe("queued");
});
test("overlapping retries are bound to the original failure", async () => {
  const batch = await queue.submit("grid", await input());
  mode("fail");
  for (let i = 0; i < 4; i++) await queue.tick();
  const gate = Promise.withResolvers<void>(),
    select = queue.profiles.select.bind(queue.profiles);
  vi.spyOn(queue.profiles, "select").mockImplementationOnce(async (...args) => {
    await gate.promise;
    return select(...args);
  });
  const delayed = queue.retry("first", batch.id, 0);
  await queue.retry("second", batch.id, 0);
  await queue.tick();
  gate.resolve();
  await expect(delayed).rejects.toMatchObject({ status: 409 });
  expect(store.batch(batch.id).slots[0].attempts).toHaveLength(2);
});

test("a tight host reserve defers a queued tile without spending an attempt", async () => {
  const batch = await queue.submit("one", await input());
  const admit = vi.fn(() => false);
  const guarded = new Queue(store, queue.profiles, () => {}, fatal, 3000, {
    admit,
    running: () => true,
  });
  await guarded.tick();
  expect(admit).toHaveBeenCalledWith(0);
  expect(store.batch(batch.id)).toEqual(batch);
  expect(existsSync(file("jobs.jsonl"))).toBe(false);
  admit.mockReturnValue(true);
  await guarded.tick();
  const slot = store.batch(batch.id).slots[0];
  expect(slot.attempts).toHaveLength(1);
  expect(slot.attempts[0].state).toBe("succeeded");
});

test("a cancelled claim cannot attach itself to a retry; old batch receipts do not follow new work", async () => {
  const batch = await queue.submit("all", await input());
  const ticking = queue.tick();
  const result = queue.cancelBatch("batch", batch.id);
  expect(result.status).toBe("cancelled");
  await ticking;
  expect(existsSync(file("jobs.jsonl"))).toBe(false);
  expect(() =>
    queue.cancel("batch", "generate", batch.slots[0].attempts[0].id),
  ).toThrow();
  const retried = await queue.retry("retry", batch.id, 0);
  const attempt = retried.slots[0].attempts.at(-1)!;
  expect(attempt.state).toBe("queued");
  queue.cancelBatch("batch", batch.id);
  expect(queue.job("generate", attempt.id).state).toBe("queued");
  await queue.tick();
  expect(store.batch(batch.id).status).toBe("partial");
  expect(queue.cancel("done", "generate", attempt.id).state).toBe("succeeded");
  expect(store.batch(batch.id).slots[0].outputId).toBeTruthy();
  expect(fatal).not.toHaveBeenCalled();
});
test("cancel during dispatch prevents launch and settles without restarting", async () => {
  const batch = await queue.submit("one", await input());
  const { id } = batch.slots[0].attempts[0];
  const worker = new Queue(
    store,
    queue.profiles,
    () => {
      if (queue.job("generate", id).state === "dispatching")
        queue.cancel("one", "generate", id);
    },
    fatal,
  );
  await worker.tick();
  expect(queue.job("generate", id).state).toBe("cancelled");
  expect(existsSync(file("jobs.jsonl"))).toBe(false);
  expect(fatal).not.toHaveBeenCalled();
});
test("a live batch cancel preserves completed images and recovery settles flagged work", async () => {
  const batch = await queue.submit("one", await input());
  await queue.tick();
  const image = store.batch(batch.id).slots[0].outputId!;
  mode("slow");
  const running = queue.tick();
  await vi.waitFor(() =>
    expect(store.batch(batch.id).slots[1].attempts[0].state).toBe("running"),
  );
  const stopping = queue.cancelBatch("one", batch.id);
  expect(stopping.status).toBe("active");
  expect(stopping.slots[1].attempts[0].cancelRequested).toBe(true);
  expect(queue.cancelBatch("one", batch.id)).toEqual(stopping);
  await running;
  expect(fatal).toHaveBeenCalledOnce();
  const worker = new Queue(store, queue.profiles, () => {}, fatal);
  worker.recover();
  const settled = store.batch(batch.id);
  expect(settled.status).toBe("partial");
  expect(settled.slots[0].outputId).toBe(image);
  expect(
    settled.slots.slice(1).every((s) => s.attempts[0].state === "cancelled"),
  ).toBe(true);
  expect(settled.slots.slice(1).every((s) => !s.outputId)).toBe(true);
});

test("person details follow the photo through parent variations and frozen rerolls", async () => {
  const batch = await queue.submit("one", await input());
  await queue.tick();
  const parentOutputId = store.batch(batch.id).slots[0].outputId!;
  const png = await sharp({
    create: { width: 18, height: 12, channels: 3, background: "green" },
  })
    .png()
    .toBuffer();
  const character = await saveAsset(store, png, "Vocalist", "character");
  const hair = store.prompt("Hair", "Red curls", "hair");
  const style = store.prompt("Style", "Woodcut", "style");
  const draft = {
    ...command.draft,
    savedPromptIds: [hair.id],
    style: { name: style.name, text: style.text },
    character: [character.id],
  };
  const variation = { kind: "vary", draft, parentOutputId } as const;
  const { directives, digest, revision, effectivePrompts } =
    await queue.preview(variation);
  const text = effectivePrompts[0];
  expect(text).toContain("Hair: Red curls");
  expect(text).toContain("Artistic style: Woodcut");
  const child = await queue.submit("two", {
    command: variation,
    directives,
    digest,
    expectedRevision: revision,
  });
  const changed = { ...draft, style: { ...draft.style, text: "Pastel" } };
  const count = store.db.prepare("SELECT count(*) FROM batches");
  const before = count.get();
  await expect(
    queue.submit("stale-style", {
      command: { ...variation, draft: changed },
      directives,
      digest,
      expectedRevision: revision,
    }),
  ).rejects.toMatchObject({ status: 409, code: "stale" });
  expect(count.get()).toEqual(before);
  await expect(
    queue.preview({
      ...variation,
      draft: { ...draft, style: { name: "Wide", text: "雪".repeat(800) } },
    }),
  ).rejects.toMatchObject({ code: "prompt_size" });
  store.patch("prompts", hair.id, { archived: true });
  const reroll = await queue.preview({ kind: "reroll", batchId: child.id });
  expect(reroll.effectivePrompts[0]).toContain(child.snapshot.text);
  const noPhoto = await queue.preview({
    kind: "grid",
    draft: {
      ...draft,
      character: [],
      savedPromptIds: [],
    },
  });
  expect(noPhoto.effectivePrompts[0]).not.toContain("image 2");
});
import { solid } from "../fixtures/solid.js";
import { scene, portraits } from "../fixtures/scene.js";
import { EditProfiles } from "../fixtures/profiles.js";
import { turbo } from "@genny/contracts";
test("a rename invalidates approval without changing the rendered bytes", async () => {
  const q = new Queue(
    store,
    new EditProfiles(makeConfig(root)),
    () => {},
    fatal,
  );
  const layout = scene(512, 512, 1),
    o = solid();
  layout.objects = [o];
  const photo = await saveAsset(
    store,
    (await portraits())[0],
    "Portrait",
    "character",
  );
  const mapped = {
    scene: layout,
    bindings: [{ figureId: layout.figures[0].id, characterAssetId: photo.id }],
  };
  const request: Command = {
    kind: "grid",
    draft: { ...command.draft, model: turbo, mapped },
  };
  const a = await q.preview(request);
  o.label = o.parts[0].name = "new name";
  const b = await q.preview(request);
  expect(a.mapped!.png).toBe(b.mapped!.png);
  expect(a.digest).not.toBe(b.digest);
  await expect(
    q.submit("old-name", {
      command: request,
      directives: [],
      digest: a.digest,
      expectedRevision: a.revision,
    }),
  ).rejects.toMatchObject({ status: 409 });
});
