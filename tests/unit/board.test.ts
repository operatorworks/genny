import { compileMapped } from "../../apps/server/src/inference/compile.js";
import { expect, test } from "vitest";
import sharp from "sharp";
import { Board, PoseScene } from "@genny/contracts";
import {
  aim,
  axis,
  buildMannequin,
  landmarks,
  mul,
  projection,
  projectScene,
  solveLimb,
} from "@genny/pose3d";
import { scene, portraits, clasp } from "../fixtures/scene.js";
import { renderBoard } from "../../apps/server/src/inference/board.js";

async function draw(s: PoseScene, photos?: Buffer[], width = 512) {
  const palette = photos ?? (await portraits());
  const result = await renderBoard(
    s,
    (id) => palette[s.figures.findIndex((f) => f.id === id)],
    { width, height: width },
    512,
  );
  Board.parse(result.board);
  return result;
}
function prompt(
  s: PoseScene,
  frame: Awaited<ReturnType<typeof draw>>,
  directed = false,
) {
  return compileMapped(
    {
      scene: s,
      freeText: "At a concert",
      bindings: s.figures.map(({ id }, i) => ({
        figureId: id,
        characterAssetId: crypto.randomUUID(),
        overrides: directed && i === 0 ? { hair: "silver" } : undefined,
      })),
    },
    { maxPromptBytes: 2048 },
    frame,
  ).effectivePrompts[0];
}
function photoScene(
  width: number,
  height: number,
  left: number,
  top: number,
  size: number,
) {
  const s = scene(width, height, 1);
  s.origin = {
    kind: "photo",
    hash: "a".repeat(64),
    assetId: crypto.randomUUID(),
    detectorRevision: "fixture",
  };
  s.camera = { mode: "photo" };
  s.photoCrop = { left, top, size };
  return PoseScene.parse(s);
}
async function colorAt(bytes: Buffer, left: number, top: number) {
  return (
    await sharp(bytes)
      .extract({ left, top, width: 1, height: 1 })
      .raw()
      .toBuffer()
  ).toString("hex");
}

test("closed bounded surface mesh has consistent ownership and unit normals", () => {
  const f = scene().figures[0];
  const { vertices, triangles } = buildMannequin(f);
  expect(triangles.length).toBeLessThanOrEqual(4096);
  const edges = new Map<string, number>();
  for (const t of triangles) {
    expect(t.owner).toBe(f.id);
    for (let i = 0; i < 3; i++) {
      const key = [t.indices[i], t.indices[(i + 1) % 3]].sort().join();
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  expect(new Set(edges.values())).toEqual(new Set([2]));
  for (const v of vertices) expect(Math.hypot(...v.normal)).toBeCloseTo(1, 6);
});

test("nearer surface wins at each end of crossing arms regardless of input order", async () => {
  const s = scene(512, 512, 2),
    photos = await portraits();
  for (const [i, { rig }] of s.figures.entries()) {
    rig.root = [i ? 0.19 : -0.19, 0, i ? -2.3 : -2.5];
    aim(rig, 13 + i, [0, 0.26, i ? -2.5 : -2.3]);
    rig.slots[15 + i].hidden = true;
  }
  const frame = await draw(s, photos);
  expect(await colorAt(frame.bytes, 256, 120)).toBe("008000");
  expect(await colorAt(frame.bytes, 256, 165)).toBe("ff0000");
  expect(frame.board.targets[0].visibility[11]).toBe("occluded");
  expect(frame.board.targets[0].points[11]).not.toBeNull();
  expect(frame.board.targets[0].visibility[19]).toBe("hidden");
  expect(frame.board.targets[0].points[19]).toBeNull();
  s.figures.reverse();
  const reordered = await draw(s, [photos[1], photos[0]]);
  expect(reordered.board.preparedHash).toBe(frame.board.preparedHash);
});

test("three stable targets and bounded owned cells survive a portrait swap and Repeat", async () => {
  const s = scene(512, 512, 3),
    photos = await portraits();
  const a = await draw(s, photos, 1024),
    b = await draw(s, photos.reverse(), 1024);
  expect(a.board).toMatchObject({
    renderer: "composition-v9",
    guide: { left: 0, top: 0, width: 1024, height: 1024 },
    k: 2,
  });
  expect((await sharp(a.bytes).metadata()).channels).toBe(3);
  expect(a.board.targets).toEqual(b.board.targets);
  expect(a.board.cells).toEqual(b.board.cells);
  expect(a.board.geometryHash).toBe(b.board.geometryHash);
  expect(a.board.preparedHash).not.toBe(b.board.preparedHash);
  expect((await draw(s, photos.reverse(), 1024)).bytes.equals(a.bytes)).toBe(
    true,
  );
  for (const patch of [
    { left: -1 },
    { top: -1 },
    { left: 1024 },
    { top: 1024 },
    { width: 0 },
    { height: 0 },
  ]) {
    const invalid = structuredClone(a.board);
    Object.assign(invalid.cells[0], patch);
    expect(Board.safeParse(invalid).success).toBe(false);
  }
});

test.each([
  [512, 768, 32, 132, 448],
  [768, 512, 196, 30, 448],
])(
  "photo crop transform matches saved projection for %i × %i",
  async (w, h, left, top, size) => {
    const s = photoScene(w, h, left, top, size);
    const { board } = await draw(s);
    const projected = projectScene(s)[0];
    expect(board.scale).toBeCloseTo(512 / size);
    expect(board.offsetX).toBeCloseTo((-left * 512) / size);
    expect(board.offsetY).toBeCloseTo((-top * 512) / size);
    expect(board.targets[0].segments).toEqual(projected.segments);
    expect(board.targets[0].points).toEqual(
      projected.points.map((p) => (p.outside ? null : [p.x, p.y])),
    );
  },
);

test("head-only portrait retains framing, omits garments and never copies the face onto the back", async () => {
  const s = photoScene(512, 512, 226, 38, 60);
  const marked = await sharp({
    create: { width: 512, height: 512, channels: 3, background: "blue" },
  })
    .composite([
      {
        left: 226,
        top: 70,
        input: {
          create: { width: 60, height: 48, channels: 3, background: "red" },
        },
      },
    ])
    .png()
    .toBuffer();
  const front = await draw(s, [marked]);
  const t = front.board.targets[0];
  expect(t.visibility[0]).toBe("visible");
  expect(t.visibility[11]).toBe("outside");
  expect(t.shirt || t.trousers).toBe(false);
  expect(prompt(s, front)).toMatchInlineSnapshot(`
    "Retouch this rough photo composite into a seamless realistic photograph. Preserve each visible face, hairstyle, body shape, position and pose. Keep the same framing, scale, cropped limbs and overlap. Apply only the following changes.
    A (center)
    At a concert"
  `);
  expect(prompt(s, front, true)).not.toContain("wearing");
  expect((await colorAt(front.bytes, 256, 256)).slice(2)).toBe("0000");
  const rig = s.figures[0].rig;
  rig.orientation = axis([0, 1, 0], Math.PI);
  const back = await draw(s, [marked]);
  expect(back.board.targets[0].visibility[0]).toBe("occluded");
  expect((await colorAt(back.bytes, 256, 256)).slice(0, 4)).toBe("0000");
  rig.orientation = axis([0, 1, 0], Math.PI / 2);
  const profile = await draw(s, [marked]);
  expect(profile.board.cells[0].width).toBeGreaterThan(350);
});

test("a cropped forearm fills the frame with both endpoints outside", async () => {
  const s = photoScene(512, 512, 318, 218, 30);
  const rig = s.figures[0].rig;
  const p = projectScene(s)[0];
  expect(p.points[13].y).toBeLessThan(0);
  expect(p.points[15].y).toBeGreaterThan(512);
  const { board, bytes } = await draw(s);
  expect(
    board.targets[0].segments.some(
      ([, y, , y2]) => Math.abs(y) < 1e-6 && Math.abs(y2 - 512) < 1e-6,
    ),
  ).toBe(true);
  expect(board.cells[0]).toMatchObject({ top: 0, height: 512 });
  expect(await colorAt(bytes, 256, 256)).not.toBe("dad7d0");
  rig.slots[13].hidden = true;
  await expect(draw(s)).rejects.toMatchObject({ code: "coverage" });
});

test.each([
  [-0.15, 16],
  [1.15, 15],
])(
  "signed wrist at x=%f and hips below the frame stay outside",
  async (x, j) => {
    const s = scene(512, 512, 1);
    const rig = s.figures[0].rig;
    rig.root = [0, 0, -1.55];
    const v = projection(s, 512);
    const pt = landmarks(rig)[j];
    rig.root[0] = v.world(512 * x, 256, -pt[2])[0] - pt[0];
    rig.root[1] = v.world(256, 512 * 1.1, 1.55)[1];
    const { board } = await draw(s);
    const t = board.targets[0],
      p = projectScene(s)[0].points;
    expect(p[j].x / 512).toBeCloseTo(x);
    expect(p[23].y / 512).toBeCloseTo(1.1);
    for (const index of [j, 23, 24]) {
      expect(t.visibility[index]).toBe("outside");
      expect(t.points[index]).toBeNull();
      expect(t.depth[index]).toBeNull();
    }
  },
);
test("near-plane crossings do not allocate projected extents or discard visible geometry", async () => {
  const s = scene(512, 512, 1),
    rig = s.figures[0].rig;
  rig.root = [0, -0.51, -0.19];
  aim(rig, 13, [0, 0, 0.09]);
  expect(projectScene(s)[0].points[13].clipped).toBe(true);
  const { board } = await draw(s);
  expect(board.targets[0].visibility[13]).toBe("outside");
  expect(board.cells[0].width).toBeLessThanOrEqual(512);
});

test("seat is behind, foreground occludes, and assigned figures must own at least one pixel", async () => {
  const s = scene(512, 512, 2);
  const before = await draw(s);
  s.seat = { left: 0.1, right: 0.9, top: 0.66, floor: 0.87 };
  const seated = await draw(s);
  expect(seated.board.targets).toEqual(before.board.targets);
  expect(seated.board.preparedHash).not.toEqual(before.board.preparedHash);
  s.foreground = { left: 0.1, right: 0.4, top: 0.66, bottom: 0.9 };
  const covered = await draw(s);
  expect(covered.board.targets[0].visibility[25]).toBe("occluded");
  expect(covered.board.targets[0].points).toEqual(
    before.board.targets[0].points,
  );
  expect(await colorAt(covered.bytes, 128, 389)).toBe("96643d");
  s.foreground = { left: 0, right: 0.5, top: 0, bottom: 1 };
  await expect(draw(s)).rejects.toMatchObject({
    status: 422,
    code: "coverage",
  });
  delete s.foreground;
  s.figures[1].rig = structuredClone(s.figures[0].rig);
  await expect(draw(s)).rejects.toThrow(/Reframe, reveal or remove/);
  s.seat.floor = 0.4;
  expect(PoseScene.safeParse(s).success).toBe(false);
});

test.each(["clasp", "shoulder"] as const)(
  "%s needs visible contact and physical proximity even for identical screen positions",
  async (kind) => {
    const s = scene(512, 512, 2),
      [a, b] = s.figures;
    if (kind === "clasp") clasp(s, 0, 256, 206);
    else {
      a.rig.root[0] = -0.34;
      b.rig.root[0] = 0.34;
      a.rig = solveLimb(a.rig, 15, [0.15, 0.51, -2.32]).rig;
    }
    const frame = await draw(s);
    const expected = kind === "clasp" ? "natural grip" : "hand resting";
    expect(prompt(s, frame)).toContain(expected);
    const elbow = frame.board.targets[0].points[13]!;
    expect(frame.board.contacts).toMatchObject([
      {
        kind,
        a: { figureId: a.id, joint: 15 },
        b: { figureId: b.id, joint: kind === "clasp" ? 16 : 12 },
      },
    ]);
    const [x, y] = frame.board.targets[0].points[15]!;
    const cover = ([x, y]: number[]) => ({
      left: (x - 5) / 512,
      right: (x + 5) / 512,
      top: (y - 5) / 512,
      bottom: (y + 5) / 512,
    });
    s.foreground = cover(elbow);
    const covered = await draw(s);
    expect(covered.board.targets[0].visibility[13]).toBe("occluded");
    expect(covered.board.contacts).toEqual(frame.board.contacts);
    s.foreground = cover([x, y]);
    expect((await draw(s)).board.contacts).toEqual([]);
    delete s.foreground;
    a.rig.slots[15].hidden = true;
    expect((await draw(s)).board.contacts).toEqual([]);
    a.rig.slots[15].hidden = false;
    b.rig.root = mul(b.rig.root, 1.2);
    b.rig.scale *= 1.2;
    const apart = await draw(s);
    const joint = kind === "clasp" ? 16 : 12;
    expect(apart.board.targets[1].points[joint]).toEqual(
      frame.board.targets[1].points[joint]!.map((v) => expect.closeTo(v, 6)),
    );
    expect(apart.board.contacts).toEqual([]);
    expect(prompt(s, apart)).not.toContain(expected);
  },
);

test("visible cell centers determine directions and ambiguous same-color overrides fail closed", async () => {
  const s = scene(512, 512, 3);
  const [red] = await portraits();
  const frame = await draw(s, [red, red, red]);
  expect(prompt(s, frame, true)).toContain(
    "A (the person on the left wearing red): hair = silver",
  );
  // Exercise the compiler independently from the impossibility of two
  // identical opaque bodies owning the very same pixels.
  const [a, b, c] = frame.board.cells;
  Object.assign(a, { left: 260, top: 60, width: 96, height: 250 });
  Object.assign(b, { left: 160, top: 60, width: 96, height: 250 });
  Object.assign(c, { left: 208, top: 60, width: 96, height: 250 });
  const text = prompt(s, frame, true);
  expect(text).toContain("A (the rightmost person in the center wearing red)");
  expect(text).toContain(
    "Keep B (the leftmost person in the center wearing red)",
  );
  expect(text).toContain(
    "Keep C (the middle person in the center wearing red)",
  );
  Object.assign(b, { ...a, top: 30 });
  expect(prompt(s, frame, true)).toContain(
    "A (the lower rightmost person in the center wearing red)",
  );
  Object.assign(b, a);
  expect(() => prompt(s, frame, true)).toThrow(/Separate overlapping figures/);
  expect(prompt(s, frame)).toContain("A (center)\nB (center)");
});

test("a hand can pass in front of a face and behind it without moving either anchor in the shot", async () => {
  const s = photoScene(512, 512, 226, 38, 60);
  const f = s.figures[0],
    view = projection(s, 512),
    nose = projectScene(s)[0].points[0];
  const marked = await sharp({
    create: { width: 512, height: 512, channels: 3, background: "blue" },
  })
    .composite([
      {
        left: 246,
        top: 88,
        input: {
          create: { width: 20, height: 24, channels: 3, background: "red" },
        },
      },
    ])
    .png()
    .toBuffer();
  for (const depth of [2.06, 2.63]) {
    f.rig = solveLimb(
      f.rig,
      15,
      view.world(nose.x, nose.y, depth),
      0,
      [0.28, 0.45, -2.32],
    ).rig;
    const { board, bytes } = await draw(s, [marked]),
      target = board.targets[0];
    expect(target.points[15]).toEqual([
      expect.closeTo(nose.x, 5),
      expect.closeTo(nose.y, 5),
    ]);
    const front = depth < nose.depth;
    expect(target.visibility[0]).toBe(front ? "occluded" : "visible");
    expect(target.visibility[15]).toBe(front ? "visible" : "occluded");
    expect(target.visibility[13]).toBe("outside");
    const pixel = await colorAt(bytes, 256, 252);
    expect(front ? pixel.startsWith("0000") : pixel.endsWith("0000")).toBe(
      true,
    );
  }
});

test("a visible clasp survives a tight crop over both elbows and a partner-occluded wrist", async () => {
  const s = scene(512, 512, 2);
  clasp(s, 0, 256, 206);
  const crop = photoScene(512, 512, 216, 166, 80);
  crop.figures = s.figures;
  const { board } = await draw(crop),
    [a, b] = board.targets;
  expect(a.visibility[13]).toBe("outside");
  expect(b.visibility[14]).toBe("outside");
  expect(a.visibility[15]).toBe("visible");
  expect(b.visibility[16]).toBe("occluded");
  expect(board.contacts).toMatchObject([
    { kind: "clasp", visible: { figureId: a.figureId, joint: 15 } },
  ]);
  const outsider = scene(512, 512, 1).figures[0];
  outsider.label = "C";
  crop.figures.push(outsider);
  outsider.rig.scale = 0.38;
  outsider.rig.root = projection(crop, 512).world(256, 256, 1.86);
  // A third person's body hides the clasp but leaves both forearms in view.
  const blocked = await draw(crop);
  expect(blocked.board.contacts).toEqual([]);
});

test("a wide stance retains fabric between the upper thighs", async () => {
  const s = scene(512, 512, 1),
    r = s.figures[0].rig;
  aim(r, 25, [0.23, -0.41, -2.4]);
  aim(r, 26, [-0.23, -0.41, -2.4]);
  const { bytes } = await draw(s);
  expect(await colorAt(bytes, 256, 269)).toMatch(/^[a-f][0-9a-f]0000$/);
  expect(await colorAt(bytes, 256, 350)).toBe("dad7d0");
});

test("duplicate figures, nonfinite coordinates and hidden structural anchors fail closed", () => {
  const s = scene();
  s.figures[1].id = s.figures[0].id;
  expect(PoseScene.safeParse(s).success).toBe(false);
  const t = scene();
  t.figures[0].rig.root[0] = Infinity;
  expect(PoseScene.safeParse(t).success).toBe(false);
  const u = scene();
  u.figures[0].rig.slots[11].hidden = true;
  expect(PoseScene.safeParse(u).success).toBe(false);
});
test("facial anchors follow the visible side of the skull", async () => {
  const s = scene(512, 512, 1),
    r = s.figures[0].rig;
  for (const depth of [0.5, 1, 2.4]) {
    r.root = [0, -0.7, -depth];
    const { visibility } = (await draw(s)).board.targets[0];
    for (const i of [0, 1, 2, 3, 4, 5, 6, 9, 10])
      expect(visibility[i]).toBe("visible");
  }
  r.orientation = axis([0, 1, 0], Math.PI / 2);
  const side = (await draw(s)).board.targets[0].visibility;
  for (const i of [1, 2, 3, 7, 9]) expect(side[i]).toBe("occluded");
  for (const i of [6, 8, 10]) expect(side[i]).toBe("visible");
  r.orientation = axis([0, 1, 0], Math.PI);
  const back = (await draw(s)).board.targets[0].visibility;
  for (const i of [0, 1, 2, 3, 4, 5, 6, 9, 10])
    expect(back[i]).toBe("occluded");
});
test("each exposed fingertip lies on its rendered hand", async () => {
  const s = scene(512, 512, 1),
    r = s.figures[0].rig;
  for (const i of [0, 1]) {
    const [x, y, z] = landmarks(r)[15 + i];
    for (const depth of [0.6, 2.4]) {
      s.camera = {
        mode: "custom",
        position: [x, y, z + depth],
        orientation: [0, 0, 0, 1],
        fov: 45,
      };
      const { visibility } = (await draw(s)).board.targets[0];
      expect([15, 17, 19, 21].map((k) => visibility[k + i])).toEqual(
        Array(4).fill("visible"),
      );
    }
  }
});

test("a head surface behind a camera-facing ear cannot hide it", async () => {
  const { board } = await draw(scene(512, 512, 3));
  expect(board.targets[0].visibility[7]).toBe("visible");
  expect(board.targets[2].visibility[8]).toBe("visible");
});
import { solid } from "../fixtures/solid.js";
test("split visible anchors land on owned pixels, hidden members allowed, masks reject empty objects", async () => {
  const s = scene(512, 512, 1),
    a = solid("cube", [-0.5, 0, -2.4]);
  a.parts.push(solid().parts[0], solid("sphere", [0, 0, 2]).parts[0]);
  a.label = 'a "pair"';
  s.objects = [a];
  const frame = await draw(s),
    b = frame.bounds.get(a.id)!;
  expect(b.left).toBeLessThan(128);
  expect(b.right).toBeGreaterThan(384);
  expect(Math.abs(b.x - 256)).toBeGreaterThan(90);
  expect(prompt(s, frame)).toContain(JSON.stringify(a.label));
  expect(frame.board.cells).toHaveLength(1);
  s.foreground = { left: 0, right: 0.4, top: 0.1, bottom: 0.9 };
  expect((await draw(s)).bounds.get(a.id)!.left).toBeGreaterThan(300);
  a.parts.splice(1, 1);
  await expect(draw(s)).rejects.toMatchObject({
    status: 422,
    code: "coverage",
  });
});
test("duplicate labels, matching garment and near plane clipping", async () => {
  const s = scene(512, 512, 1);
  s.objects = [solid("cube", [-0.5, 0, -2.4]), solid()];
  const frame = await draw(s);
  frame.colors.set(s.figures[0].id, "teal");
  const text = prompt(s, frame, true);
  expect(text).toContain("wearing teal");
  expect(text).toContain("Teal placeholder");
  expect(text.match(/placeholder at .* = "cube"/g)).toHaveLength(2);
  frame.bounds.clear();
  expect(() => prompt(s, frame)).toThrow();
  const p = s.objects[0].parts[0];
  p.position = [0.011, 0, -0.014];
  p.size = [0.012, 0.02, 0.014];
  p.orientation = axis([0, 1, 0], 0.7);
  s.objects.pop();
  expect((await draw(s)).bounds.size).toBe(1);
});
test("max solid budget renders within worker and PNG limits", async () => {
  const s = scene(512, 512, 3),
    lens = projection(s, 512);
  s.objects = Array.from({ length: 12 }, (_, i) =>
    solid("sphere", lens.world(50 + 82 * (i % 6), i < 6 ? 60 : 452, 1.8)),
  );
  const start = performance.now(),
    f = await draw(s);
  console.log(
    "12 spheres",
    Math.round(performance.now() - start),
    "ms",
    f.bytes.length,
    "bytes",
  );
  expect(f.bounds.size).toBe(12);
  expect(f.bytes.length).toBeLessThan(1024 * 1024);
});
test("earlier coplanar surfaces own all ties until the small box moves in front", async () => {
  const s = scene(512, 512, 1),
    big = solid(),
    small = solid();
  big.parts[0].size = [0.7, 0.7, 0.2];
  s.objects = [big, small];
  await expect(draw(s)).rejects.toMatchObject({ code: "coverage" });
  small.parts[0].position[2] += 0.001;
  expect((await draw(s)).bounds.size).toBe(2);
});
test("cropped photo hand masks a sphere behind it and yields to one in front", async () => {
  const s = photoScene(640, 512, 55, 20, 470),
    lens = projection(s, 512);
  const hand = projectScene(s)[0].points[15];
  const o = solid("sphere", lens.world(hand.x, hand.y, hand.depth + 0.5));
  o.parts[0].size = [0.15, 0.2, 0.1];
  s.objects = [o];
  const rear = await draw(s);
  expect(rear.board.targets[0].visibility[15]).toBe("visible");
  o.parts[0].position = lens.world(hand.x, hand.y, hand.depth - 0.5);
  const front = await draw(s);
  expect(front.board.targets[0].visibility[15]).toBe("occluded");
  expect(front.board.preparedHash).not.toBe(rear.board.preparedHash);
  expect(() =>
    compileMapped(
      { scene: s, bindings: [], freeText: "Daylight" },
      { maxPromptBytes: 300 },
      front,
    ),
  ).toThrow(/byte limit/);
});
