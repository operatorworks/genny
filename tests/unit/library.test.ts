import { randomUUID } from "node:crypto";
import {
  readFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, test } from "vitest";
import { base, type Command, type RecipeDraft } from "@genny/contracts";
import { publish, saveAsset } from "../../apps/server/src/assets.js";
import { digest } from "../../apps/server/src/common.js";
import { Store } from "../../apps/server/src/store.js";
import { resolveRecipe } from "../../apps/server/src/recipes.js";
import { Queue } from "../../apps/server/src/queue.js";
import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { makeConfig } from "../fixtures/profiles.js";

let root: string;
let store: Store;
const empty: RecipeDraft = {
  model: base,
  character: [],

  scene: [],
  savedPromptIds: [],
  freeText: "",
};
const image = () =>
  sharp({
    create: { width: 12, height: 16, channels: 3, background: "orange" },
  });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "library-"));
  store = new Store(root);
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

test("two roles can share one normalized and rotated file across restarts", async () => {
  const bytes = await image()
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const a = await saveAsset(store, bytes, "Face", "character");
  const b = await saveAsset(store, bytes, "Gesture", "pose");
  expect(a.id).not.toBe(b.id);
  expect(a).toMatchObject({ width: 16, height: 12 });
  expect(store.db.prepare("SELECT count(*) n FROM blobs").get()?.n).toBe(1);
  const png = store.image(a.id);
  const meta = await sharp(png).metadata();
  expect(meta.format).toBe("png");
  expect(meta.exif).toBeUndefined();
  store.close();
  store = new Store(root);
  expect(statSync(root).mode & 0o777).toBe(0o700);
  expect(store.image(b.id)).toEqual(png);
  expect(store.db.prepare("PRAGMA foreign_keys").get()?.foreign_keys).toBe(1);
  expect(store.db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe(
    "wal",
  );
  expect(store.db.prepare("PRAGMA synchronous").get()?.synchronous).toBe(2);
  const path = join(store.blobs, digest(png) + ".png");
  writeFileSync(path, "broken");
  expect(() => store.image(a.id)).toThrow(/verification/);
  rmSync(path);
  expect(() => store.image(a.id)).toThrow(/unavailable/);
});

test("refuses newer schema versions without rewriting them", () => {
  expect(store.db.prepare("PRAGMA user_version").get()?.user_version).toBe(7);
  store.db.exec("PRAGMA user_version=8");
  expect(() => new Store(root)).toThrow(/Unsupported/);
  expect(store.db.prepare("PRAGMA user_version").get()?.user_version).toBe(8);
});

test("failed database commit leaves an orphan that a later upload safely reuses", async () => {
  const png = await image().png().toBuffer();
  const register = await publish(store, png);
  expect(() =>
    store.tx(() => {
      register();
      throw Error("abort");
    }),
  ).toThrow("abort");
  expect(store.db.prepare("SELECT * FROM blobs").get()).toBeUndefined();
  expect(store.page("assets").items).toHaveLength(0);
  expect(store.read(digest(png))).toEqual(png);
  const saved = await saveAsset(store, png, "Recovery", "scene");
  expect(store.image(saved.id)).toEqual(png);
});

test("malformed, unsupported and oversized images are rejected", async () => {
  const save = (bytes: Buffer) => saveAsset(store, bytes, "Bad", "scene");
  await expect(save(Buffer.from("not an image"))).rejects.toMatchObject({
    status: 422,
  });
  await expect(save(await image().gif().toBuffer())).rejects.toMatchObject({
    status: 422,
  });
  await expect(save(Buffer.alloc(20 * 1024 * 1024 + 1))).rejects.toMatchObject({
    status: 413,
  });
  const animation = await sharp(
    Buffer.concat([Buffer.alloc(12), Buffer.alloc(12, 255)]),
    {
      raw: { width: 2, height: 4, channels: 3, pageHeight: 2 },
    },
  )
    .webp({ delay: [100, 100] })
    .toBuffer();
  await expect(save(animation)).rejects.toMatchObject({ status: 422 });
  const oversized = await sharp({
    create: { width: 5000, height: 5001, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  await expect(save(oversized)).rejects.toMatchObject({ status: 413 });
  expect(store.page("assets").items).toHaveLength(0);
});

test("pagination remains stable during inserts and edits", () => {
  const first = store.prompt("First", "Early");
  for (let i = 0; i < 25; i++) store.prompt("Item " + i, "Prompt");
  const page = store.page("prompts");
  store.prompt("Latest", "New");
  store.patch("prompts", first.id, { name: "Old" });
  const tail = store.page("prompts", page.cursor);
  expect(tail.items.map((p) => p.name)).toEqual(["Item 0", "Old"]);
  expect(tail.cursor).toBeUndefined();
});

test("photos alone work while empty grids, wrong roles and ten inputs fail", async () => {
  const scene = await saveAsset(
    store,
    await image().webp().toBuffer(),
    "Forest",
    "scene",
  );
  const resolve = (fields: Partial<RecipeDraft>) =>
    resolveRecipe(store, { kind: "grid", draft: { ...empty, ...fields } });
  expect(resolve({ scene: [scene.id] }).text).toContain(
    "Compose one coherent image using the numbered references.",
  );
  expect(() => resolve({})).toThrow(/Add a prompt/);
  expect(() => resolve({ character: [scene.id] })).toThrow(/matching/);
  expect(() =>
    resolve({ scene: Array(9).fill(scene.id), character: [scene.id] }),
  ).toThrow(/nine/);
  expect(() =>
    resolveRecipe(store, {
      kind: "vary",
      parentOutputId: scene.id,
      draft: empty,
    }),
  ).toThrow(/completed/);
});

test("archived inputs outlive a grid, variation and refinement", async () => {
  const profiles = new Profiles(makeConfig(root));
  const queue = new Queue(
    store,
    profiles,
    () => {},
    () => {
      throw Error("unexpected dispatch failure");
    },
  );
  async function generate(command: Command) {
    const { directives, revision, digest } = await queue.preview(command);
    const batch = await queue.submit(randomUUID(), {
      command,
      directives,
      expectedRevision: revision,
      digest,
    });
    for (const _slot of batch.slots) await queue.tick();
    const done = store.batch(batch.id);
    expect(done.status).toBe("complete");
    return done;
  }
  const bytes = await image().png().toBuffer();
  const face = await saveAsset(store, bytes, "Face", "character");
  const pose = await saveAsset(store, bytes, "Posture", "pose");
  const scene = await saveAsset(store, bytes, "Setting", "scene");
  const a = store.prompt("Style", "Ink", "style");
  const b = store.prompt("Time", "Autumn", "palette");
  const draft = {
    ...empty,
    character: [face.id],

    scene: [scene.id],
    savedPromptIds: [b.id],
    style: { name: a.name, text: a.text },
    freeText: "Clouds",
  };
  const grid = await generate({ kind: "grid", draft });
  const [identity, background] = grid.snapshot.inputs.filter(
    (i) => i.kind === "asset",
  );
  expect(identity.preparedHash).toBe(identity.hash);
  expect(background.preparedHash).toBe(background.hash);
  expect(grid.snapshot.text).toContain(
    "only the character references for identity",
  );
  const rerolled = await generate({ kind: "reroll", batchId: grid.id });
  expect(rerolled.snapshot.inputs).toEqual(grid.snapshot.inputs);
  expect(
    grid.snapshot.text.startsWith(
      "Clouds\nArtistic style: Ink\nPalette: Autumn",
    ),
  ).toBe(true);
  store.patch("prompts", a.id, { name: "Edited", archived: true });
  store.patch("assets", face.id, { archived: true });
  await expect(queue.preview({ kind: "grid", draft })).rejects.toMatchObject({
    status: 409,
  });
  const reroll = resolveRecipe(store, { kind: "reroll", batchId: grid.id });
  expect(reroll.prompts).toEqual([b]);
  expect(reroll.text).toEqual(grid.snapshot.text);
  expect(reroll.exclude).toEqual(grid.snapshot.directives);
  const first = grid.slots[1].outputId!;
  const variation = await generate({
    kind: "vary",
    parentOutputId: first,
    draft,
  });
  expect(variation.snapshot.text).toMatch(
    /identity from image 2[\s\S]*setting from image 3/,
  );
  const second = variation.slots[2].outputId!;
  const refined = await generate({
    kind: "refine",
    parentOutputId: second,
    draft,
    instruction: "Add fog",
  });
  for (const batch of [grid, variation, refined]) {
    const stored = store.batch(batch.id);
    expect(stored.snapshot.draft.style).toEqual(draft.style);
    expect(stored.slots).toHaveLength(batch === refined ? 1 : 4);
    for (const slot of stored.slots)
      expect(
        slot.attempts[0].effectivePrompt.split("Artistic style: Ink"),
      ).toHaveLength(2);
  }
  const replay = resolveRecipe(store, { kind: "reroll", batchId: refined.id });
  expect(replay.text).toContain("Add fog");
  expect(replay.parentOutputId).toBe(second);
  expect(replay.inputs.map((i) => i.asset.id)).toEqual([
    second,
    face.id,

    scene.id,
  ]);
  const style = { name: "Crisp", text: "Sharpen every contour" };
  const original = await generate({ kind: "grid", draft: { ...empty, style } });
  const parent = original.slots[2].outputId!;
  const fallback = "Compose one coherent image using the numbered references.";
  expect(
    resolveRecipe(store, {
      kind: "vary",
      parentOutputId: parent,
      draft: empty,
    }).text,
  ).toContain(fallback);

  async function edit(parentOutputId: string, instruction: string) {
    const command = {
      kind: "refine" as const,
      parentOutputId,
      draft: empty,
      instruction,
    };
    const preview = await queue.preview(command);
    const child = await generate(command);
    expect(child.snapshot.draft.style).toBeUndefined();
    expect(child.snapshot.inputs[0]).toMatchObject({
      kind: "asset",
      asset: { id: parentOutputId },
    });
    for (const text of [
      ...preview.effectivePrompts,
      child.snapshot.text,
      child.slots[0].attempts[0].effectivePrompt,
    ]) {
      expect(text).not.toContain(style.text);
      expect(text).not.toContain("Artistic style:");
      expect(text).not.toContain(fallback);
      expect(text).toContain("preserve unchanged details from image 1");
      expect(text.split(instruction)).toHaveLength(2);
    }
    return child;
  }
  const child = await edit(parent, "Add a pin");
  await edit(child.slots[0].outputId!, "Make the pin gold");
  const repeat = await generate({ kind: "reroll", batchId: child.id });
  expect(repeat.snapshot.text).toBe(child.snapshot.text);
  for (const slot of repeat.slots)
    expect(slot.attempts[0].effectivePrompt).toContain(child.snapshot.text);
  expect(store.batch(original.id).snapshot.draft.style).toEqual(style);
  store.close();
  store = new Store(root);
  expect(store.batch(refined.id).sourceBatchId).toBe(variation.id);
  expect(store.batch(variation.id).sourceBatchId).toBe(grid.id);
  expect(store.batch(grid.id)).toEqual(grid);
  expect(store.page("assets").items).toHaveLength(3);
}, 30000);

test("only active prompt references can go to vision and they do not consume guidance slots", async () => {
  const q = new Queue(
    store,
    new Profiles(makeConfig(root)),
    () => {},
    () => {
      throw Error();
    },
  );
  const png = await image().png().toBuffer();
  const ref = await saveAsset(store, png, "Orange", "prompt-reference");
  const other = await saveAsset(store, png, "Pose", "pose");
  expect(() =>
    resolveRecipe(store, {
      kind: "grid",
      draft: { ...empty, scene: [ref.id] },
    }),
  ).toThrow(/matching/);
  expect(() => q.describe(randomUUID(), other.id)).toThrow(
    expect.objectContaining({ status: 422 }),
  );
  expect(() => q.describe(randomUUID(), ref.id)).toThrow(
    expect.objectContaining({ code: "vision" }),
  );
  expect(q.active).toBe(false);
  store.patch("assets", ref.id, { archived: true });
  expect(() => q.describe(randomUUID(), ref.id)).toThrow(
    expect.objectContaining({ status: 422 }),
  );
});

test("all saved style writes use the editor's UTF-16 limits", () => {
  const name = "🌊".repeat(61);
  expect(() => store.prompt(name, "Ink", "style")).toThrow();
  const saved = store.prompt("Ocean", "Ink", "style");
  expect(() => store.patch("prompts", saved.id, { name })).toThrow();
  expect(() =>
    store.editPrompt(saved.id, {
      name: saved.name,
      text: "🌊".repeat(1025),
      expectedName: saved.name,
      expectedText: saved.text,
    }),
  ).toThrow();
  expect(store.saved(saved.id)).toEqual(saved);
});

test("scoped text never contributes pixels and independent attributes bind in role order", async () => {
  const png = await image().png().toBuffer();
  const ref = await saveAsset(store, png, "Reference", "prompt-reference");
  const face = await saveAsset(store, png, "Character", "character");
  const scene = await saveAsset(store, png, "Setting", "scene");
  const { referencePromptRoles: promptRoles } =
    await import("@genny/contracts");
  const scoped = promptRoles
    .slice(1)
    .map((role) => store.prompt(role, "Only " + role, role, ref.id));
  const resolve = (fields: Partial<RecipeDraft>) =>
    resolveRecipe(store, { kind: "grid", draft: { ...empty, ...fields } });
  const style = { name: "Drawing", text: "Ink" };
  const invalid = store.prompt(style.name, style.text, "style", ref.id);
  for (const selection of [undefined, style])
    expect(() =>
      resolve({ style: selection, savedPromptIds: [invalid.id] }),
    ).toThrow(
      expect.objectContaining({ status: 422, code: "style_reference" }),
    );
  expect(resolve({ style }).text).toBe("Artistic style: Ink");
  expect(resolve({ freeText: "Sky" }).text).toBe("Sky");
  const text = resolve({ savedPromptIds: scoped.map((p) => p.id).reverse() });
  expect(text.inputs).toEqual([]);
  expect(text.text.split("\n").map((line) => line.split(": ")[1])).toEqual(
    scoped.map((p) => p.text),
  );
  store.patch("assets", ref.id, { archived: true });
  {
    const mixed = resolve({
      character: [face.id],

      scene: [scene.id],
      freeText: "A competing face",
      savedPromptIds: scoped.map((p) => p.id),
    });
    expect(mixed.inputs.map((i) => i.asset.id)).toEqual([face.id, scene.id]);
    expect(mixed.text).toContain("A competing face");
    expect(mixed.text).toContain("only the character references for identity");
    expect(mixed.text).not.toContain("identity and hair");
  }
  expect(() =>
    resolve({ savedPromptIds: [store.prompt("General", "Old").id] }),
  ).toThrow(/main text/);
  expect(() =>
    resolve({
      savedPromptIds: [
        scoped[0].id,
        store.prompt("Other", "Jacket", "outfit").id,
      ],
    }),
  ).toThrow(/only one/);
  for (const role of ["outfit", "object"] as const) {
    const item = await saveAsset(store, png, role, role);
    const photo = { character: [face.id], [role]: [item.id] };
    const result = resolve(photo);
    expect(result.inputs.map((i) => i.asset.id)).toEqual([face.id, item.id]);
    expect(result.text).toMatch(/only .* from image 2/);
    expect(result.text).toContain("only the character references for identity");
    expect(() =>
      resolve({
        ...photo,
        savedPromptIds: [scoped.find((p) => p.role === role)!.id],
      }),
    ).toThrow(/only one/);
  }
});

test("new edits on historical stacked prompts send the parent plus nine ordered PNGs without vision", async () => {
  const q = new Queue(
    store,
    new Profiles(makeConfig(root)),
    () => {},
    () => {
      throw Error("unexpected recovery");
    },
  );
  async function submit(command: Command) {
    const { revision, directives, digest } = await q.preview(command);
    return q.submit(randomUUID(), {
      command,
      directives,
      digest,
      expectedRevision: revision,
    });
  }
  const original = await submit({
    kind: "grid",
    draft: { ...empty, freeText: "Old" },
  });
  await q.tick();
  const parentOutputId = store.batch(original.id).slots[0].outputId!;
  q.cancelBatch(randomUUID(), original.id);
  const old = [
    store.prompt("First", "Before"),
    store.prompt("Second", "After"),
  ];
  const snapshot = JSON.stringify({
    ...original.snapshot,
    draft: { ...empty, savedPromptIds: old.map((p) => p.id) },
    prompts: old.map(({ role, ...p }) => p),
    text: "Before\nAfter",
  });
  store.db
    .prepare("UPDATE batches SET snapshot=? WHERE id=?")
    .run(snapshot, original.id);
  const replay = await submit({ kind: "reroll", batchId: original.id });
  expect(replay.snapshot.text).toBe("Before\nAfter");
  expect(replay.snapshot.prompts).toEqual(old);
  q.cancelBatch(randomUUID(), replay.id);
  const draft: RecipeDraft = {
    ...empty,
    freeText: "Before\nAfter",
    character: [],
    scene: [],
    outfit: [],
    object: [],
  };
  const ordered = [parentOutputId];
  for (const role of [
    "character",
    "character",
    "character",
    "scene",
    "scene",
    "scene",
    "scene",
    "outfit",
    "object",
  ] as const) {
    const bytes = await image()
      .resize(20 + ordered.length)
      .png()
      .toBuffer();
    const { id } = await saveAsset(store, bytes, role, role);
    draft[role]!.push(id);
    ordered.push(id);
  }
  const donor = await saveAsset(
    store,
    await image().png().toBuffer(),
    "Sample",
    "prompt-reference",
  );
  const { name, text } = store.prompt("Art", "Ink wash", "style", donor.id);
  draft.style = { name, text };
  for (const kind of ["vary", "refine"] as const) {
    const batch = await submit(
      kind === "vary"
        ? { kind, draft, parentOutputId }
        : { kind, draft, parentOutputId, instruction: "Add trees" },
    );
    expect(
      batch.snapshot.inputs.map((i) => i.kind === "asset" && i.asset.id),
    ).toEqual(ordered);
    expect(batch.snapshot.text).toMatch(
      /garment from image 9.*\n.*object from image 10/,
    );
    await q.tick();
    const worker = JSON.parse(
      readFileSync(join(root, "jobs.jsonl"), "utf8").trim().split("\n").at(-1)!,
    );
    expect(worker.hashes).toEqual(ordered.map((id) => store.input(id).hash));
    expect(worker.prompt).toEqual(batch.slots[0].attempts[0].effectivePrompt);
    q.cancelBatch(randomUUID(), batch.id);
  }
  expect(existsSync(join(root, "vision.jsonl"))).toBe(false);
  expect(
    store.db.prepare("SELECT snapshot FROM batches WHERE id=?").get(original.id)
      ?.snapshot,
  ).toBe(snapshot);
}, 30000);

test("editing scoped text invalidates previews but keeps old batches and rerolls frozen", async () => {
  const q = new Queue(
    store,
    new Profiles(makeConfig(root)),
    () => {},
    () => {
      throw Error("unexpected restart");
    },
  );
  const lighting = store.prompt("Light", "Sunrise", "lighting");
  const command: Command = {
    kind: "grid",
    draft: { ...empty, savedPromptIds: [lighting.id] },
  };
  const { revision, directives, digest } = await q.preview(command);
  const body = { command, directives, digest, expectedRevision: revision };
  const key = randomUUID();
  const first = await q.submit(key, body);
  store.editPrompt(lighting.id, {
    name: "Updated",
    text: "Dusk",
    expectedName: lighting.name,
    expectedText: lighting.text,
  });
  await expect(q.submit(randomUUID(), body)).rejects.toMatchObject({
    code: "stale",
  });
  expect((await q.submit(key, body)).snapshot).toEqual(first.snapshot);
  const reroll = await q.preview({ kind: "reroll", batchId: first.id });
  expect(reroll.effectivePrompts.every((p) => p.includes("Sunrise"))).toBe(
    true,
  );
  expect(
    (await q.preview(command)).effectivePrompts.every((p) =>
      p.includes("Dusk"),
    ),
  ).toBe(true);
});

test("image metadata belongs to the original and each destination reuses one reference", async () => {
  const bytes = await image().png().toBuffer();
  const a = await saveAsset(store, bytes, "First", "image", [
    "  ＮIGHT ",
    "wide   shot",
    "night",
  ]);
  expect(a).toMatchObject({ tags: ["night", "wide shot"] });
  expect(() => store.replaceTags(a.id, ["a,b"])).toThrow(/transaction/);
  expect(store.input(a.id).asset).toEqual(a);
  for (const role of ["pose", "character", "prompt-reference"] as const) {
    const ref = store.useImage(a.id, { role });
    expect(store.useImage(a.id, { role })).toEqual(ref);
    expect(store.image(ref.id)).toEqual(store.image(a.id));
    expect(() => store.useImage(ref.id, { role })).toThrow();
    store.patch("assets", ref.id, { name: "Independent", archived: true });
    expect(() => store.useImage(a.id, { role })).toThrow(/Restore/);
    expect(store.useImage(a.id, { role, restore: true })).toMatchObject({
      id: ref.id,
      archived: false,
      name: "Independent",
    });
  }
  expect(store.page("assets").items).toHaveLength(4);
  expect(store.db.prepare("SELECT count(*) n FROM blobs").get()?.n).toBe(1);
  const b = await saveAsset(store, bytes, "Second", "image");
  expect(() =>
    store.patchAsset(a.id, { name: "Invalid", tags: ["a,b"] }),
  ).toThrow();
  expect(store.input(a.id).asset).toEqual(a);
  expect(store.patchAsset(a.id, { tags: [] })).toMatchObject({
    name: "First",
    tags: [],
  });
  store.patchAsset(a.id, { name: "Edited", tags: ["new"], archived: true });
  expect(() => store.useImage(a.id, { role: "character" })).toThrow();
  store.close();
  store = new Store(root);
  expect(store.input(a.id).asset).toMatchObject({
    name: "Edited",
    tags: ["new"],
    archived: true,
  });
  expect(store.input(b.id).asset).toMatchObject({ name: "Second", tags: [] });
  expect(
    store
      .page("assets")
      .items.filter((x) => x.name === "Independent" && !x.archived),
  ).toHaveLength(3);
});

import { CreatePose, PoseChange } from "@genny/contracts";
import { scratch } from "../../apps/web/src/poseDraft.js";
import { placeObject } from "../../apps/web/src/poseObjects.js";

test("schema 6 upgrades transactionally and failed DDL retains the previous database", () => {
  store.db.exec("PRAGMA user_version=6");
  expect(() => new Store(root)).toThrow(/already exists/);
  expect(store.db.prepare("PRAGMA user_version").get()?.user_version).toBe(6);
  store.db.exec("DROP TABLE saved_poses");
  store.close();
  store = new Store(root);
  expect(store.poses()).toEqual([]);
});
test("saved scenes survive restart, retry, archive, restore and stale writes", () => {
  const { scene } = scratch();
  scene.objects = [placeObject(scene, "cube")!];
  const input = CreatePose.parse({ id: randomUUID(), name: "Reach", scene });
  expect(CreatePose.safeParse({ ...input, bindings: [] }).success).toBe(false);
  expect(
    CreatePose.safeParse({ ...input, scene: { ...scene, figures: [] } })
      .success,
  ).toBe(false);
  expect(PoseChange.safeParse({ revision: 1 }).success).toBe(false);
  const saved = store.createPose(input);
  expect(store.createPose(input)).toEqual(saved);
  expect(() => store.createPose({ ...input, name: "Duplicate" })).toThrow(
    /already/,
  );
  store.close();
  store = new Store(root);
  expect(store.poses()).toEqual([saved]);
  expect(
    store.updatePose(saved.id, { revision: 1, archived: true }).revision,
  ).toBe(2);
  expect(() =>
    store.updatePose(saved.id, { revision: 1, name: "Stale" }),
  ).toThrow(/changed/);
  expect(store.updatePose(saved.id, { revision: 2, archived: false })).toEqual({
    ...saved,
    revision: 3,
  });
});
test("photo source must be active and match at scene write only", async () => {
  const a = await saveAsset(
    store,
    await image().png().toBuffer(),
    "Source",
    "pose",
  );
  const input = CreatePose.parse({
    id: randomUUID(),
    name: "Photo",
    scene: {
      ...scratch().scene,
      width: 12,
      height: 16,
      camera: { mode: "photo" },
      photoCrop: { left: 0, top: 0, size: 12 },
      origin: {
        kind: "photo",
        assetId: a.id,
        hash: store.input(a.id).hash,
        detectorRevision: "test",
      },
    },
  });
  expect(() =>
    store.createPose({ ...input, scene: { ...input.scene, width: 13 } }),
  ).toThrow(/original/);
  store.createPose(input);
  store.patchAsset(a.id, { archived: true });
  expect(() =>
    store.updatePose(input.id, { revision: 1, scene: input.scene }),
  ).toThrow(/archived/);
  expect(
    store.updatePose(input.id, { revision: 1, name: "Still here" }).revision,
  ).toBe(2);
});
