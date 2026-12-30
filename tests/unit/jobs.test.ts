import { test, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { base, type Command, StudioEvent } from "@genny/contracts";
import { Queue } from "../../apps/server/src/queue.js";
import { Store } from "../../apps/server/src/store.js";
import { saveAsset } from "../../apps/server/src/assets.js";
import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { makeVisionConfig } from "../fixtures/profiles.js";

let root: string, store: Store, queue: Queue, ref: string;
const fatal = vi.fn();
const mode = (value: string) => writeFileSync(join(root, "vision-mode"), value);
const notify = (event: StudioEvent) => {
  StudioEvent.parse(event);
  if ("taskId" in event)
    expect(queue.job("describe", event.taskId)).toMatchObject({
      revision: event.revision,
    });
};
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "jobs-"));
  store = new Store(root);
  const profiles = new Profiles(makeVisionConfig(root));
  await profiles.verifyVision();
  fatal.mockClear();
  queue = new Queue(store, profiles, notify, fatal);
  const bytes = await sharp({
    create: { width: 10, height: 10, channels: 3, background: "green" },
  })
    .png()
    .toBuffer();
  ref = (await saveAsset(store, bytes, "Reference", "prompt-reference")).id;
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});
test("one dispatch sequence orders mixed work, a blocked edit holds its place", async () => {
  const asset = await saveAsset(
    store,
    store.image(ref),
    "Subject",
    "character",
  );
  const command: Command = {
    kind: "grid",
    draft: {
      model: base,
      character: [asset.id],

      scene: [],
      savedPromptIds: [],
      freeText: "A cat",
    },
  };
  const { directives, digest, revision } = await queue.preview(command);
  const input = { command, directives, digest, expectedRevision: revision };
  const first = await queue.submit("one", input);
  const task = queue.describe("one", ref);
  await queue.submit("two", input);
  const admit = vi.fn((n: number) => n === 0);
  const guarded = new Queue(store, queue.profiles, notify, fatal, 3000, {
    admit,
    running: () => true,
  });
  for (let i = 0; i < 3; i++) await guarded.tick();
  expect(guarded.jobs("active").items[0].waitReason).toBe("memory");
  expect(guarded.job("describe", task.id).waitReason).toContain(
    first.slots[0].attempts[0].id,
  );
  expect(existsSync(join(root, "vision.jsonl"))).toBe(false);
  admit.mockReturnValue(true);
  for (let i = 0; i < 4; i++)
    await Promise.all([guarded.tick(), guarded.tick()]);
  expect(guarded.jobs("active").items[0].id).toBe(task.id);
  await guarded.tick();
  expect(admit).toHaveBeenCalledWith(0, true);
  expect(guarded.jobs("review").items).toMatchObject([{ id: task.id }]);
  expect(guarded.jobs("active").items).toHaveLength(4);
  expect(fatal).not.toHaveBeenCalled();
});
test("reviews survive restart and edits, each save creates only one prompt", async () => {
  const task = queue.describe("one", ref, "style");
  expect(queue.describe("two", ref, "style").id).toBe(task.id);
  expect(() => queue.describe("two", ref)).toThrow();
  mode("split");
  await queue.tick();
  const current = queue.job("describe", task.id);
  if (current.kind !== "describe") throw Error();
  expect(current).toMatchObject({ state: "succeeded", review: "pending" });
  expect(JSON.stringify(queue.jobs("review"))).not.toContain(
    current.generatedText!,
  );
  expect(store.page("prompts").items).toEqual([]);
  const draft = { revision: current.revision, name: "Draft", text: "Edited" };
  const tooLong = "🌊".repeat(61);
  expect(() => queue.review(task.id, { ...draft, name: tooLong })).toThrow();
  expect(() =>
    queue.saveReview("oversize", task.id, {
      ...draft,
      text: "🌊".repeat(1025),
    }),
  ).toThrow();
  queue.review(task.id, draft);
  expect(() => queue.review(task.id, draft)).toThrow();
  store.close();
  store = new Store(root);
  queue = new Queue(store, queue.profiles, notify, fatal);
  queue.recover();
  const edit = { ...draft, revision: current.revision + 1 };
  expect(queue.job("describe", task.id)).toMatchObject({
    editedName: "Draft",
    editedText: "Edited",
  });
  store.patch("assets", ref, { archived: true });
  expect(() => queue.saveReview("save", task.id, edit)).toThrow(
    expect.objectContaining({ status: 409, code: "archived" }),
  );
  store.patch("assets", ref, { archived: false });
  const saved = queue.saveReview("save", task.id, edit);
  expect(saved).toMatchObject({ text: edit.text, role: "style" });
  expect(queue.saveReview("save", task.id, edit)).toEqual(saved);
  expect(() => queue.saveReview("other", task.id, edit)).toThrow();
  expect(() =>
    queue.saveReview("save", task.id, { ...edit, name: "Changed" }),
  ).toThrow();
  expect(store.page("prompts").items).toHaveLength(1);
  expect(queue.jobs("review").items).toEqual([]);
});
test("busy yields to eligible work, bounded retries and archived frozen data", async () => {
  const task = queue.describe("one", ref);
  const later = queue.describe("two", ref, "style");
  store.patch("assets", ref, { archived: true });
  mode("busy");
  await queue.tick();
  expect(queue.job("describe", task.id)).toMatchObject({
    state: "queued",
    waitReason: "busy",
  });
  mode("");
  await queue.tick();
  expect(queue.job("describe", later.id).state).toBe("succeeded");
  mode("busy");
  for (let i = 0; i < 5; i++) {
    store.db.exec("UPDATE library_tasks SET next_at=0");
    await queue.tick();
  }
  expect(queue.job("describe", task.id)).toMatchObject({
    state: "failed",
    reason: "busy",
    retryable: true,
  });
  const retry = queue.retryDescription("r", task.id);
  expect(queue.retryDescription("r", task.id).id).toBe(retry.id);
  expect(() => queue.retryDescription("other", task.id)).toThrow();
  mode("");
  await queue.tick();
  expect(queue.job("describe", retry.id).state).toBe("succeeded");
});
test("cancel during an active child persists intent and requires supervisor restart", async () => {
  mode("slow");
  const task = queue.describe("one", ref);
  const other = queue.describe("two", ref, "style");
  const running = queue.tick();
  await vi.waitFor(() =>
    expect(queue.job("describe", task.id).state).toBe("running"),
  );
  expect(queue.cancel("c", "describe", task.id).cancelRequested).toBe(true);
  expect(queue.stopping("c")).toBe(true);
  await running;
  await queue.tick();
  expect(fatal).toHaveBeenCalledOnce();
  const worker = new Queue(store, queue.profiles, notify, fatal);
  worker.recover();
  expect(worker.job("describe", task.id).state).toBe("cancelled");
  expect(worker.stopping("c")).toBe(false);
  expect(worker.job("describe", other.id).state).toBe("queued");
  mode("");
  await worker.tick();
  expect(worker.job("describe", other.id).state).toBe("succeeded");
});
test("missing input fails only its own task; paused jobs persist across recovery", async () => {
  const task = queue.describe("one", ref);
  writeFileSync(join(root, "paused"), "");
  queue.recover();
  await queue.tick();
  expect(queue.job("describe", task.id).waitReason).toBe("paused");
  rmSync(join(root, "paused"));
  rmSync(join(store.blobs, store.input(ref).hash + ".png"));
  await queue.tick();
  expect(queue.job("describe", task.id)).toMatchObject({
    state: "failed",
    reason: "missing_blob",
  });
  expect(fatal).not.toHaveBeenCalled();
});
test("keyset paging covers both directions without duplicate rows", () => {
  for (let i = 0; i < 26; i++) {
    const job = queue.describe(String(i), ref);
    queue.cancel(String(i), "describe", job.id);
  }
  const page = queue.jobs("recent");
  const all = [...page.items, ...queue.jobs("recent", page.cursor).items];
  expect(all.map((row) => row.dispatchSeq)).toEqual(
    Array.from({ length: 26 }, (_, i) => 26 - i),
  );
});

test("checkpoint verification can defer a claim, a different extractor cannot replace frozen work", async () => {
  const task = queue.describe("one", ref);
  const vision = queue.profiles.vision();
  vi.spyOn(queue.profiles, "vision").mockReturnValueOnce({
    ...vision,
    revision: "0".repeat(64),
  });
  await queue.tick();
  expect(queue.job("describe", task.id)).toMatchObject({
    state: "failed",
    reason: "stale",
    retryable: false,
  });
  expect(existsSync(join(root, "vision.jsonl"))).toBe(false);
  expect(() => queue.retryDescription("stale", task.id)).toThrow(/fresh/);
  const replacement = queue.describe("two", ref);
  writeFileSync(
    join(root, "vision/model-00002-of-00002.safetensors"),
    "altered",
  );
  await queue.tick();
  expect(queue.job("describe", replacement.id)).toMatchObject({
    state: "queued",
    waitReason: "unavailable",
  });
  await queue.profiles.verifyVision();
  expect(existsSync(join(root, "vision.jsonl"))).toBe(false);
});
test("a stale completion notification cannot overwrite a successful task", async () => {
  const job = queue.describe("one", ref);
  await queue.tick();
  expect(queue.cancel("after", "describe", job.id).state).toBe("succeeded");
  expect(queue.jobs("review").items).toHaveLength(1);
  expect(() => queue.retryDescription("again", job.id)).toThrow();
});

test("a checkpoint change during claim defers only the affected job", async () => {
  const task = queue.describe("one", ref);
  const config = queue.profiles.vision();
  vi.spyOn(queue.profiles, "vision").mockImplementationOnce(() => {
    writeFileSync(join(root, "vision/tokenizer.json"), "thawed");
    return config;
  });
  await queue.tick();
  expect(fatal).not.toHaveBeenCalled();
  expect(queue.job("describe", task.id)).toMatchObject({
    state: "queued",
    waitReason: "unavailable",
  });
  expect(existsSync(join(root, "vision.jsonl"))).toBe(false);
});
test("a worker that exits cleanly with excessive output fails only its own task", async () => {
  const task = queue.describe("one", ref);
  mode("oversize");
  await queue.tick();
  expect(fatal).not.toHaveBeenCalled();
  expect(queue.job("describe", task.id).state).toBe("failed");
  mode("");
  const successor = queue.retryDescription("two", task.id);
  await queue.tick();
  expect(queue.job("describe", task.id)).toMatchObject({
    successorId: successor.id,
    retryable: false,
  });
  expect(queue.job("describe", successor.id).state).toBe("succeeded");
});
