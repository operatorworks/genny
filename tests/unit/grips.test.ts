import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import sharp from "sharp";
import { turbo, type RecipeSnapshot } from "@genny/contracts";
import { digest } from "../../apps/server/src/common.js";
import { planGripEdits } from "../../apps/server/src/inference/grips.js";
import { renderBoard } from "../../apps/server/src/inference/board.js";
import { scene, clasp } from "../fixtures/scene.js";

async function frame(
  background: string,
  patches: {
    left: number;
    top: number;
    width: number;
    height: number;
    color: string;
  }[],
) {
  return sharp({ create: { width: 512, height: 512, channels: 3, background } })
    .composite(
      patches.map(({ left, top, width, height, color }) => ({
        left,
        top,
        input: {
          create: { width, height, channels: 3 as const, background: color },
        },
      })),
    )
    .png()
    .toBuffer();
}

async function fixture(button = false) {
  const layout = scene(512, 512, 3);
  clasp(layout, 0, 171, 234);
  clasp(layout, 1, 341, 234);
  const photos = await Promise.all(
    ["#2e75ac", "#ff6800", "#317949"].map((color, i) =>
      frame(i === 1 ? "#853e20" : "#eebc9d", [
        { left: 190, top: 220, width: 120, height: 120, color },
        ...(button
          ? [{ left: 256, top: 275, width: 1, height: 1, color: "#ffffff" }]
          : []),
      ]),
    ),
  );
  const { board, colors } = await renderBoard(
    layout,
    (id) => photos[layout.figures.findIndex((f) => f.id === id)],
    { width: 512, height: 512 },
    512,
  );
  const characters = photos.map((bytes) => ({
    asset: { id: randomUUID() },
    hash: digest(bytes),
  }));
  const bindings = layout.figures.map((f, i) => ({
    figureId: f.id,
    characterAssetId: characters[i].asset.id,
  }));
  const snapshot = {
    inputs: [board],
    draft: { model: turbo, mapped: { scene: layout, bindings } },
    settings: { width: 512, height: 512 },
    characters,
  } as RecipeSnapshot;
  const parent = await frame(
    "#bdbdbd",
    [158, 328].map((left) => ({
      left,
      top: 234,
      width: 26,
      height: 30,
      color: "#ebb798",
    })),
  );
  const lookup = (hash: string) =>
    photos[characters.findIndex((c) => c.hash === hash)];
  const parentId = randomUUID();
  return {
    snapshot,
    colors,
    board,
    bindings,
    characters,
    run: (shoulders = false, mirrorGrips = false) =>
      planGripEdits(snapshot, parentId, parent, lookup, {
        shoulders,
        mirrorGrips,
      }),
  };
}
test("two localized edits follow actual hand centers and bound portraits through a rotation", async () => {
  const { run, bindings, characters } = await fixture();
  const first = await run();
  expect(first.map((p) => p.center)).toEqual([
    [171, 249],
    [341, 249],
  ]);
  expect(first.map((p) => p.owners.map((o) => o.sleeve))).toEqual([
    ["blue", "orange"],
    ["orange", "green"],
  ]);
  expect(first[0].command).toMatchObject({
    kind: "refine",
    region: { left: 115, top: 193, size: 112 },
  });
  expect(first[0].command).toMatchObject({
    instruction: expect.stringContaining(
      "blue sleeve on the left has fair skin",
    ),
  });
  const mirrored = await run(false, true);
  expect(mirrored[0].command).toMatchObject({
    region: { mirror: true, left: 115, top: 193, size: 112 },
    instruction: expect.stringContaining(
      "blue sleeve on the right has fair skin",
    ),
    draft: { freeText: expect.stringContaining("orange sleeve on the left") },
  });
  for (const [i, b] of bindings.entries())
    b.characterAssetId = characters[(i + 1) % 3].asset.id;
  const swapped = await run();
  expect(swapped.map((p) => p.owners.map((o) => o.sleeve))).toEqual([
    ["orange", "green"],
    ["green", "blue"],
  ]);
  expect(swapped[0].command).toMatchObject({
    instruction: expect.stringContaining(
      "green sleeve on the right has fair skin",
    ),
  });
});
test("separate wrists stay unchanged and ambiguous contacts fail closed", async () => {
  const { run, board } = await fixture();
  const [a, b, c] = board.targets;
  c.points[16] = a.points[15];
  board.contacts.push({
    ...board.contacts[0],
    a: { figureId: a.figureId, joint: 15 },
    b: { figureId: c.figureId, joint: 16 },
  });
  await expect(run()).rejects.toMatchObject({ code: "grip" });
  a.points[15] = b.points[15] = c.points[16] = null;
  expect(await run()).toEqual([]);
});

test("a hand on a neighboring shoulder keeps the reaching person's cuff", async () => {
  const { run, board } = await fixture();
  const [a, b, c] = board.targets;
  for (const t of [a, b, c]) t.points[15] = t.points[16] = null;
  board.contacts = [
    {
      kind: "shoulder",
      a: { figureId: a.figureId, joint: 15 },
      b: { figureId: b.figureId, joint: 12 },
      visible: { figureId: a.figureId, joint: 15 },
    },
  ];
  a.points[15] = [227, 114];
  a.points[13] = [190, 165];
  b.points[12] = [250, 110];
  b.points[11] = [303, 110];
  expect(await run()).toEqual([]);
  const edits = await run(true);
  expect(edits).toHaveLength(1);
  expect(edits[0].center).toEqual([239, 112]);
  expect(edits[0].owners.map((o) => [o.sleeve, o.joint])).toEqual([
    ["blue", 15],
    ["orange", 12],
  ]);
  expect(edits[0].command).toMatchObject({
    instruction: expect.stringContaining("blue cuff"),
  });
  c.points[12] = [230, 110];
  board.contacts.push({
    ...board.contacts[0],
    b: { figureId: c.figureId, joint: 12 },
  });
  await expect(run(true)).rejects.toMatchObject({ code: "grip" });
});

test("a button at the shirt center does not change garment names between the board and hand edits", async () => {
  const { colors, run } = await fixture(true);
  expect([...colors.values()].sort()).toEqual(["blue", "green", "orange"]);
  for (const edit of await run()) {
    for (const owner of edit.owners)
      expect(owner.sleeve).toBe(colors.get(owner.figureId));
  }
});
test("frozen signed elbows disambiguate cuffs outside a tight shot", async () => {
  const { snapshot } = await fixture();
  const s = snapshot.draft.mapped!.scene;
  s.figures.pop();
  snapshot.draft.mapped!.bindings.pop();
  s.origin = {
    kind: "photo",
    assetId: randomUUID(),
    hash: "a".repeat(64),
    detectorRevision: "fixture",
  };
  s.camera = { mode: "photo" };
  s.photoCrop = { left: 131, top: 194, size: 80 };
  const portrait = await frame("#444444", []);
  const { board } = await renderBoard(
    s,
    () => portrait,
    { width: 512, height: 512 },
    512,
  );
  expect(board.targets[0].points[13]).toBeNull();
  expect(board.targets[1].points[14]).toBeNull();
  snapshot.inputs[0] = board;
  const warm = await frame("#ebb798", []);
  const photos = await Promise.all(
    ["#2e75ac", "#ff6800"].map((color) =>
      frame("#eebc9d", [
        { left: 190, top: 220, width: 120, height: 120, color },
      ]),
    ),
  );
  snapshot.characters!.forEach((c, i) => {
    if (photos[i]) c.hash = digest(photos[i]);
  });
  const edits = await planGripEdits(snapshot, randomUUID(), warm, (h) =>
    photos.find((p) => digest(p) === h)!,
  );
  expect(edits.map((e) => e.owners.map((o) => o.sleeve))).toEqual([
    ["blue", "orange"],
  ]);
});
import { solid } from "../fixtures/solid.js";
import { projection } from "@genny/pose3d";
test("an intervening object blocks grip evidence", async () => {
  const s = scene(512, 512, 2);
  clasp(s, 0, 256, 206);
  const photo = await frame("red", []);
  const draw = () =>
    renderBoard(s, () => photo, { width: 512, height: 512 }, 512);
  expect((await draw()).board.contacts.length).toBeGreaterThan(0);
  s.objects = [solid("cube", projection(s, 512).world(256, 206, 1.7))];
  const frameWithObject = await draw();
  expect(frameWithObject.board.contacts).toEqual([]);
  expect(frameWithObject.board.targets[0].visibility[15]).toBe("occluded");
});
