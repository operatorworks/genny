import { test, expect } from "vitest";
import {
  FigureRig,
  chest,
  neck,
  PoseScene,
  PoseDraft,
  Mapped,
  type Observation,
} from "@genny/contracts";
import {
  axis,
  add,
  mul,
  sub,
  square,
  projection,
  fitLength,
  fitRig,
  guidePhoto,
  unit,
  type V,
  neutralRig,
  landmarks,
  project,
  solveLimb,
  distance,
  projectScene,
} from "@genny/pose3d";
import { scene } from "../fixtures/scene.js";
test("signed perspective retains offscreen points and nearer hands", () => {
  const shot = scene(512, 512, 1);
  const lens = projection(shot, 512);
  expect(lens.screen(lens.world(0, 0, 2)).outside).toBe(false);
  expect(lens.screen(lens.world(512, 256, 2)).outside).toBe(true);
  expect(lens.screen(lens.world(256, 512, 2)).outside).toBe(true);
  expect(project(shot, [0, 0, -100.1], 512).clipped).toBe(true);
  expect(project(shot, [0, 0, 0.1], 512).clipped).toBe(true);
  expect(project(shot, [-2, 0, -3], 512).x).toBeLessThan(0);
  expect(project(shot, [0, 0, -2], 512).depth).toBeLessThan(
    project(shot, [0, 0, -3], 512).depth,
  );
});
test("rig is complete without observations and IK preserves lengths", () => {
  const rig = neutralRig();
  expect(FigureRig.parse(rig)).toEqual(rig);
  expect(
    FigureRig.safeParse({ ...rig, orientation: [0, 0, 0, 0] }).success,
  ).toBe(false);
  const p = landmarks(rig);
  expect(p).toHaveLength(33);
  const q = landmarks(solveLimb(rig, 15, [4, 0, -2]).rig);
  for (const i of [11, 13])
    expect(distance(q[i], q[i + 2])).toBeCloseTo(distance(p[i], p[i + 2]), 6);
});

function observations(
  rig: FigureRig,
  width: number,
  height: number,
  world: boolean,
) {
  const crop = square(width, height);
  const view = projection(
    { camera: { mode: "photo" }, width, height, photoCrop: crop },
    512,
  );
  const joints: (Observation | null)[] = landmarks(rig).map((p) => {
    const { x, y } = view.screen(p),
      [dx, dy, dz] = sub(p, rig.root);
    return {
      x: (x / view.scale + crop.left) / width,
      y: (y / view.scale + crop.top) / height,
      confidence: 1,
      ...(world ? { world: [dx, -dy, -dz] as V } : {}),
    };
  });
  return { joints, view };
}

test.each([
  { width: 512, height: 512, yaw: 0, world: false, head: false },
  { width: 400, height: 900, yaw: Math.PI / 2, world: true, head: false },
  { width: 900, height: 400, yaw: Math.PI, world: false, head: false },
  { width: 400, height: 900, yaw: 0.68, world: false, head: true },
  { width: 900, height: 400, yaw: Math.PI / 2, world: true, head: true },
])(
  "clean photo fit at $width x $height, yaw $yaw, world $world, head only $head",
  ({ width, height, yaw, world, head }) => {
    const original = neutralRig();
    original.root = [0.17, head ? -0.72 : 0.09, head ? -0.85 : -3];
    original.orientation = axis([0, 1, 0], yaw);
    const { joints, view } = observations(original, width, height, world);
    if (head) joints.fill(null, 11);
    const fit = fitRig(joints, width, height);
    expect(FigureRig.safeParse(fit.rig).success).toBe(true);
    expect(fit.residual).toBeLessThan(2);
    const points = landmarks(fit.rig);
    landmarks(original).forEach((p, i) => {
      if (!joints[i]) return;
      const a = view.screen(p),
        b = view.screen(points[i]);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(2);
    });
    expect(fitRig(joints, width, height)).toEqual(fit);
  },
);

test("each candidate retains independent translation and depth signs, including an out-of-photo wrist", () => {
  for (const x of [-1.5, 1.5]) {
    let r = neutralRig();
    r.root = [x, 0, -3];
    r.lengths[13] = 0.59;
    r.lengths[15] = 0.52;
    r.rotations[chest] = axis([0, 1, 0], 0.3);
    r.rotations[neck] = axis([0, 1, 0], -0.2);
    const [sx, sy] = landmarks(r)[11];
    r = solveLimb(r, 15, [sx + 0.2, sy, -2]).rig;
    const { joints } = observations(r, 512, 512, true);
    const fitted = fitRig(joints, 512, 512);
    expect(fitted.rig.root[0]).toBeCloseTo(x, 4);
    expect(fitted.rig.root[2]).toBeCloseTo(-3, 4);
    expect(landmarks(fitted.rig)[15][2]).toBeCloseTo(-2, 4);
    expect(fitted.rig.slots[15].observation).toEqual(joints[15]);
    expect(fitted.rig.slots[15].provenance).toBe("detected");
    if (x > 0) expect(joints[15]?.x).toBeGreaterThan(1);
  }
});

test("missing wrist extends beyond an observed exit but an occluded limb can stay inside", () => {
  for (const x of [-0.63, 0]) {
    const original = neutralRig();
    original.root = [x, 0, -2.1];
    const { joints, view } = observations(original, 512, 512, true);
    joints[16] = { x: 0.77, y: 0.04, confidence: 0.49 };
    for (const i of [18, 20, 22]) joints[i] = null;
    const { rig } = fitRig(joints, 512, 512);
    expect(rig.slots[16]).toMatchObject({
      confidence: 0.49,
      provenance: "estimated",
      observation: joints[16],
    });
    expect(view.screen(landmarks(rig)[16]).outside).toBe(x !== 0);
    expect(rig.slots[18].observation).toBeUndefined();
  }
});

test("one reliable landmark anchors a complete template and contradictory anchors report substantial residual", () => {
  const input: (Observation | null)[] = Array(33).fill(null);
  expect(fitRig(input, 512, 512).rig).toEqual(neutralRig());
  input[0] = { x: 0.35, y: 0.22, confidence: 0.5 };
  const single = fitRig(input, 512, 512);
  expect(single.residual).toBeLessThan(0.01);
  expect(single.rig.slots[11].provenance).toBe("estimated");
  input[1] = { x: 0.92, y: 0.98, confidence: 1 };
  input[4] = { x: 0.93, y: 0.04, confidence: 1 };
  expect(fitRig(input, 512, 512).residual).toBeGreaterThan(12);
});

test.each([15, 16, 27, 28])(
  "IK retains reach, bend plane and fixed endpoints on chain %i",
  (end) => {
    const r = neutralRig(),
      p = landmarks(r),
      start = p[end - 4];
    const direction = unit(sub(p[end], start));
    const straight = solveLimb(r, end, add(start, mul(direction, 5)));
    expect(straight.unreachable).toBe(true);
    const restored = solveLimb(straight.rig, end, p[end]);
    expect(distance(landmarks(restored.rig)[end - 2], p[end - 2])).toBeLessThan(
      1e-5,
    );
    const reversed = solveLimb(r, end, sub(start, sub(p[end], start)));
    const back = solveLimb(reversed.rig, end, p[end]);
    expect(distance(landmarks(back.rig)[end - 2], p[end - 2])).toBeLessThan(
      1e-5,
    );
    const flipped = solveLimb(r, end, p[end], Math.PI);
    const pole = solveLimb(r, end, p[end], 0, landmarks(flipped.rig)[end - 2]);
    expect(distance(landmarks(pole.rig)[end], p[end])).toBeLessThan(1e-5);
    expect(
      distance(landmarks(pole.rig)[end - 2], landmarks(flipped.rig)[end - 2]),
    ).toBeLessThan(1e-5);
    const singular = solveLimb(r, end, start);
    expect(singular.unreachable).toBe(true);
    for (const solution of [
      straight,
      restored,
      reversed,
      back,
      flipped,
      pole,
      singular,
    ]) {
      expect(FigureRig.safeParse(solution.rig).success).toBe(true);
      const q = landmarks(solution.rig);
      for (const i of [end - 4, end - 2])
        expect(distance(q[i], q[i + 2])).toBeCloseTo(
          distance(p[i], p[i + 2]),
          6,
        );
    }
  },
);

test("drafts may be empty or incomplete, saved assignments round-trip with unobserved torso", () => {
  const s = scene(512, 512, 1);
  const binding = {
    figureId: s.figures[0].id,
    characterAssetId: crypto.randomUUID(),
    overrides: { hair: "dark" },
  };
  const saved = { scene: s, bindings: [binding] };
  expect(Mapped.parse(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  for (const draft of [
    { scene: { ...s, figures: [] }, bindings: [] },
    { scene: s, bindings: [] },
    { ...saved, scene: { ...s, expectedCount: 2 } },
  ]) {
    expect(PoseDraft.safeParse(draft).success).toBe(true);
    expect(Mapped.safeParse(draft).success).toBe(false);
  }
  for (const malformed of [
    { version: 1 },
    { order: [binding.figureId] },
    { camera: { mode: "photo" } },
    { photoCrop: square(512, 512) },
  ])
    expect(PoseScene.safeParse({ ...s, ...malformed }).success).toBe(false);
  for (const invalid of [
    { position: [0, 0, 101] },
    { orientation: [1, 1, 1, 1] },
    { fov: 101 },
    { fov: 9 },
  ])
    expect(
      PoseScene.safeParse({ ...s, camera: { ...s.camera, ...invalid } })
        .success,
    ).toBe(false);
  const r = s.figures[0].rig;
  for (const invalid of [
    { root: [Infinity, 0, 0] },
    { scale: 0.09 },
    { scale: 5.01 },
    { rotations: r.rotations.with(11, [0, 0, 0, 0]) },
    { lengths: r.lengths.with(15, 1) },
    { slots: r.slots.with(11, { ...r.slots[11], hidden: true }) },
  ]) {
    expect(FigureRig.safeParse({ ...r, ...invalid }).success).toBe(false);
  }
});

test.each([
  [700, 1300, 170, 640],
  [1300, 700, 640, 170],
])(
  "shifted %i by %i crop has signed edges and an independent saved camera",
  (width, height, left, top) => {
    const manual = scene(width, height, 1);
    const s = PoseScene.parse({
      ...manual,
      origin: {
        kind: "photo",
        assetId: crypto.randomUUID(),
        hash: "a".repeat(64),
        detectorRevision: "test",
      },
      camera: { mode: "photo" },
      photoCrop: { left, top, size: 500 },
    });
    const center = project(s, [0, 0, -3], 512);
    expect(center.x).toBeCloseTo(((width / 2 - left) * 512) / 500);
    expect(center.y).toBeCloseTo(((height / 2 - top) * 512) / 500);
    const custom = PoseScene.parse({ ...s, camera: manual.camera });
    expect(custom.photoCrop).toEqual(s.photoCrop);
    expect(project(custom, [0, 0, -3], 512)).toMatchObject({ x: 256, y: 256 });
    const view = projection(s, 512);
    for (const [x, y] of [
      [-0.15 * 512, 200],
      [513, 200],
      [200, -5],
      [200, 1.1 * 512],
    ]) {
      const pixel = project(s, view.world(x, y, 3), 512);
      expect(pixel.outside).toBe(true);
      expect(pixel.x).toBeCloseTo(x);
      expect(pixel.y).toBeCloseTo(y);
    }
    for (const photoCrop of [
      undefined,
      { left, top, size: 0 },
      { left: -1, top, size: 1 },
      { left, top, size: 800 },
    ])
      expect(PoseScene.safeParse({ ...s, photoCrop }).success).toBe(false);
  },
);

test("clip a shoulder span crossing both edges and another crossing the camera plane before division", () => {
  const s = scene(512, 512, 1);
  const r = s.figures[0].rig;
  r.root = [0, -0.51, -0.2];
  const crossing = projectScene(s)[0];
  expect(crossing.points[11].outside && crossing.points[12].outside).toBe(true);
  expect(crossing.segments).toContainEqual(
    [512, 256, 0, 256].map((x) => expect.closeTo(x, 5)),
  );
  r.root = [0, -0.51, -0.01];
  r.orientation = axis([0, 1, 0], Math.PI / 2 - 0.04);
  const near = projectScene(s)[0];
  expect(near.points[11].outside).toBe(false);
  expect(near.points[12].clipped).toBe(true);
  expect(near.segments).toContainEqual(
    [near.points[11].x, 256, 256, 256].map((x) => expect.closeTo(x, 5)),
  );
  expect(
    near.segments
      .flat()
      .every((n) => Number.isFinite(n) && n >= -1e-6 && n <= 512 + 1e-6),
  ).toBe(true);
  r.root = [0, 0, -2.4];
  r.slots[13].hidden = true;
  const hidden = projectScene(s)[0];
  for (const i of [13, 15, 17, 19, 21])
    expect(hidden.points[i].hidden).toBe(true);
  expect(hidden.points[11].hidden).toBe(false);
});

test("image-only bent arms fit their observed joints without pulling the torso", () => {
  for (const target of [
    [0.35, 0.6, -2.6],
    [0.22, 0.31, -2.6],
    [0.5, 0.9, -2.97],
    [0.12, 0.72, -2.8],
  ] as V[]) {
    const start = neutralRig();
    start.root = [0.25, 0.01, -3];
    const original = solveLimb(start, 15, target).rig;
    const { joints, view } = observations(original, 512, 512, false);
    const { rig } = fitRig(joints, 512, 512);
    landmarks(rig).forEach((p, i) => {
      const { x, y } = view.screen(p);
      expect(
        Math.hypot(x - joints[i]!.x * 512, y - joints[i]!.y * 512),
      ).toBeLessThan(2);
    });
  }
});
import { solid } from "../fixtures/solid.js";
import {
  buildSolid,
  transformObject,
  center,
  cross,
  dot,
  inverse,
  norm,
} from "@genny/pose3d";
test("stretched primitive winding, normals and closed edges", () => {
  for (const shape of ["cube", "cylinder", "sphere"] as const) {
    const p = solid(shape).parts[0];
    p.size = [0.2, 0.9, 0.4];
    p.orientation = axis([0, 0, 1], Math.PI / 2);
    const { vertices, triangles } = buildSolid(p);
    expect(triangles.length).toBeLessThanOrEqual(256);
    const edges = new Map<string, number>();
    for (const face of triangles) {
      const [a, b, c] = face.map((i) => vertices[i].position);
      const n = cross(sub(b, a), sub(c, a));
      expect(dot(n, sub(a, p.position))).toBeGreaterThan(0);
      face.forEach((i, j) => {
        const { normal } = vertices[i];
        expect(norm(normal)).toBeCloseTo(1, 6);
        expect(dot(n, normal)).toBeGreaterThan(0);
        if (shape === "cube") expect(dot(normal, sub(b, a))).toBeCloseTo(0, 6);
        const edge = [i, face[(j + 1) % 3]]
          .map((k) =>
            vertices[k].position.map((x) => Math.round(x * 1e7)).join(),
          )
          .sort()
          .join("/");
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      });
    }
    expect(new Set(edges.values())).toEqual(new Set([2]));
  }
});
test("rigid group pivot, inverse and atomic scale", () => {
  const o = solid(),
    q = axis([0, 0, 1], Math.PI / 2);
  o.parts.push(
    transformObject(solid("cylinder", [1, 1, -2]), { turn: q })!.parts[0],
  );
  const pivot = center(o.parts),
    scaled = transformObject(o, { scale: 1.5 })!;
  expect(center(scaled.parts)).toEqual(pivot);
  const restored = transformObject(transformObject(o, { turn: q })!, {
    turn: inverse(q),
  })!;
  o.parts.forEach((p, i) => {
    expect(distance(p.position, restored.parts[i].position)).toBeLessThan(1e-6);
    expect(scaled.parts[i].orientation).toEqual(p.orientation);
    expect(scaled.parts[i].size).toEqual(mul(p.size, 1.5));
    expect(
      distance(
        sub(scaled.parts[i].position, pivot),
        mul(sub(p.position, pivot), 1.5),
      ),
    ).toBeLessThan(1e-6);
  });
  expect(transformObject(o, { move: [99.1, 0, 0] })).toBeUndefined();
  expect(o.parts[1].position[0]).toBe(1);
});

test.each([false, true])(
  "photo fitting follows visible proportions despite template depth estimates (world %s)",
  (world) => {
    const original = neutralRig();
    const { joints, view } = observations(original, 512, 512, world);
    for (const i of [23, 24, 25, 26, 27, 28])
      joints[i]!.x += (i % 2 ? 1 : -1) * 0.052;
    for (const i of [13, 15, 17, 19, 21]) joints[i]!.x += 0.041;
    const { rig } = fitRig(joints, 512, 512);
    FigureRig.parse(rig);
    for (const i of [11, 12, 13, 15, 23, 24, 25, 26, 27, 28]) {
      const p = view.screen(landmarks(rig)[i]);
      expect(
        Math.hypot(p.x - joints[i]!.x * 512, p.y - joints[i]!.y * 512),
      ).toBeLessThan(1);
    }
  },
);

test("four full-image pins fit a figure without detections and extrapolate knees", () => {
  const r = neutralRig();
  const pins = [
    { i: 11, x: 315, y: 179 },
    { i: 12, x: 165, y: 179 },
    { i: 23, x: 288, y: 358 },
    { i: 24, x: 192, y: 358 },
  ];
  const result = guidePhoto(r, 480, 640, pins);
  expect(result.missed).toEqual([]);
  FigureRig.parse(result.rig);
  for (const { i, x, y } of pins) {
    expect(result.pixels[i].x).toBeCloseTo(x, 5);
    expect(result.pixels[i].y).toBeCloseTo(y, 5);
  }
  const knee = result.pixels[25];
  const corrected = guidePhoto(result.rig, 480, 640, [
    { i: 25, x: knee.x + 50, y: knee.y },
  ]);
  expect(corrected.missed).toEqual([]);
  for (const { i, x, y } of pins) {
    expect(corrected.pixels[i].x).toBeCloseTo(x, 5);
    expect(corrected.pixels[i].y).toBeCloseTo(y, 5);
  }
  expect(corrected.pixels[25].x).toBeCloseTo(knee.x + 50, 5);
  expect(result.pixels[25].y).toBeGreaterThan(420);
  expect(result.pixels[25].x).toBeGreaterThan(result.pixels[26].x);
  expect(r).toEqual(neutralRig());
});
test("pinning a hip blends nearby estimates with unmarked image evidence", () => {
  const r = neutralRig();
  const pin = { i: 23, x: 320, y: 310 };
  const base = guidePhoto(r, 512, 512, []);
  const estimated = guidePhoto(r, 512, 512, [pin]);
  r.slots[25] = {
    provenance: "detected",
    confidence: 1,
    hidden: false,
    observation: {
      x: (base.pixels[25].x - 30) / 512,
      y: base.pixels[25].y / 512,
      confidence: 1,
    },
  };
  const guided = guidePhoto(r, 512, 512, [pin]);
  expect(guided.pixels[23].x).toBeCloseTo(pin.x);
  expect(guided.pixels[25].x).toBeLessThan(estimated.pixels[25].x);
  expect(guided.pixels[25].x).toBeLessThan(base.pixels[25].x);
  expect(guided.rig.slots[25].observation).toEqual(r.slots[25].observation);
});

test.each([false, true])(
  "upper-body fit keeps the nose at its independent photo landmark (detail %s)",
  (detail) => {
    const original = neutralRig();
    const { joints, view } = observations(original, 512, 512, true);
    if (!detail) {
      joints.fill(null, 17, 23);
      joints.fill(null, 29);
    }
    for (let i = 11; i < (detail ? 23 : 17); i++) joints[i]!.y -= 0.035;
    for (let i = 23; i < (detail ? 33 : 29); i++)
      joints[i]!.x += i % 2 ? 0.047 : -0.047;
    const { rig } = fitRig(joints, 512, 512);
    for (const i of [0, 11, 12, 23, 24]) {
      const p = view.screen(landmarks(rig)[i]);
      expect(
        Math.hypot(p.x - joints[i]!.x * 512, p.y - joints[i]!.y * 512),
      ).toBeLessThan(1);
    }
  },
);

test("back-facing and horizontal marks orient the unobserved mannequin", () => {
  const r = neutralRig();
  const back = guidePhoto(r, 480, 640, [
    { i: 11, x: 165, y: 179 },
    { i: 12, x: 315, y: 179 },
    { i: 23, x: 192, y: 358 },
    { i: 24, x: 288, y: 358 },
  ]);
  expect(back.missed).toEqual([]);
  for (const i of [13, 25])
    expect(back.pixels[i].x).toBeLessThan(back.pixels[i + 1].x);
  const side = guidePhoto(r, 640, 480, [
    { i: 11, x: 200, y: 180 },
    { i: 12, x: 200, y: 300 },
    { i: 23, x: 380, y: 200 },
    { i: 24, x: 380, y: 280 },
  ]);
  expect(side.pixels[0].x).toBeLessThan(200);
  expect(side.pixels[25].x).toBeGreaterThan(380);
});
test("marking a hidden wrist restores its chain", () => {
  const r = neutralRig();
  r.slots[13].hidden = r.slots[15].hidden = true;
  const { rig } = guidePhoto(r, 512, 512, [{ i: 15, x: 310, y: 285 }]);
  expect([rig.slots[13].hidden, rig.slots[15].hidden]).toEqual([false, false]);
});

test("fitted bone limits agree with the rig contract", () => {
  const rig = neutralRig();
  for (const value of [0, 100]) {
    rig.lengths = rig.lengths.map((_, i) => fitLength(i, value));
    FigureRig.parse(rig);
    const outside = rig.lengths.map((n) =>
      value === 0 ? n * 0.999 : n * 1.001,
    );
    expect(FigureRig.safeParse({ ...rig, lengths: outside }).success).toBe(
      false,
    );
  }
});
