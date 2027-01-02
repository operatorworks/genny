import {
  aim,
  add,
  neutralRig,
  depthOnSegment,
  projectScene,
  landmarks,
  distance,
} from "@genny/pose3d";
import { expect, test } from "vitest";
import {
  scratch,
  editScene,
  template,
  assign,
  move,
  layer,
  detected,
  equivalent,
  resizeRig,
  separatedHands,
  turn,
  transition,
  type History,
} from "../../apps/web/src/poseDraft.js";
import { generation } from "../../apps/web/src/useGeneration.js";
import {
  FigureRig,
  turbo,
  base,
  type QualifiedProfile,
} from "@genny/contracts";
test("places a new mannequin within the scene at a boundary camera", () => {
  const { scene } = scratch();
  scene.camera = {
    mode: "custom",
    position: [99, 0, 0],
    orientation: [0, -Math.SQRT1_2, 0, Math.SQRT1_2],
    fov: 45,
  };
  expect(FigureRig.safeParse(template("B", scene).rig).success).toBe(true);
  expect(placeObject(scene, "cube")).toBeDefined();
  scene.camera.position[0] = 100;
  expect(placeObject(scene, "cube")).toBeUndefined();
});
test.each([2, 3])("binding and approval profile for %i people", (n) => {
  let m = scratch();
  for (const label of (["B", "C"] as const).slice(0, n - 1)) {
    const f = template(label);
    m.scene.figures.push(f);
  }
  for (const { id } of m.scene.figures) m = assign(m, id, crypto.randomUUID());
  const [first, other] = m.bindings;
  first.overrides = { hair: "silver" };
  const swapped = assign(m, other.figureId, first.characterAssetId);
  expect(
    swapped.bindings.find((b) => b.figureId === other.figureId)?.overrides
      ?.hair,
  ).toBe("silver");
  expect(equivalent(m, swapped)).toBe(false);
  const restored = assign(swapped, first.figureId, first.characterAssetId);
  expect(equivalent(m, restored)).toBe(true);
  const draft = {
    model: turbo as typeof turbo,
    character: [],
    scene: [],
    freeText: "",
    savedPromptIds: [],
    mapped: m,
  };
  for (const [model, count, available] of [
    [turbo, 1, true],
    [turbo, 0, true],
    [turbo, 1, false],
    [base, 1, true],
  ] as const) {
    const g = generation(
      { kind: "grid", draft, instruction: "" },
      [
        {
          model,
          count,
          available,
          action: count ? "edit" : "generate",
        } as QualifiedProfile,
      ],
      [],
    );
    expect(g.total).toBe(1);
    expect(g.switchToBase).toBe(false);
    expect(!!g.command).toBe(model === turbo && count === 1 && available);
  }
});
test("drag beyond the shot, layer along the shot ray, and undo empty drafts", () => {
  let h: History = { now: scratch(), past: [] };
  const { scene } = h.now,
    f = scene.figures[0],
    rig = f.rig;
  const before = projectScene(scene)[0].points;
  const moved = move(rig, -1, scene, 512, 0);
  f.rig = moved.rig;
  expect(projectScene(scene)[0].points.every((p) => p.outside)).toBe(true);
  f.rig = layer(rig, scene.camera, 0.75);
  for (const [i, p] of projectScene(scene)[0].points.entries()) {
    expect(p.x).toBeCloseTo(before[i].x, 6);
    expect(p.y).toBeCloseTo(before[i].y, 6);
    expect(p.depth).toBeLessThan(before[i].depth);
  }
  const empty = detected({
    width: 200,
    height: 300,
    candidates: [],
    warnings: [],
    origin: {
      kind: "photo",
      assetId: crypto.randomUUID(),
      hash: "0".repeat(64),
      detectorRevision: "fixture",
    },
  });
  h = transition(transition(h, empty), scratch());
  expect(h.past.at(-1)?.scene.figures).toHaveLength(0);
  for (let i = 0; i < 50; i++) h = transition(h, scratch());
  expect(h.past).toHaveLength(40);
});
test("limb bends preserve endpoints and head attachments stay rigid", () => {
  const { scene } = scratch(),
    rig = scene.figures[0].rig,
    p = landmarks(rig);
  const q = landmarks(move(rig, 13, scene, 100, -10).rig);
  expect(distance(q[15], p[15])).toBeLessThan(0.00001);
  expect(distance(q[13], p[13])).toBeGreaterThan(0.01);
  const rotated = landmarks(turn(rig, "Head", Math.PI / 3));
  expect(distance(rotated[0], p[0])).toBeGreaterThan(0.05);
  expect(distance(rotated[0], rotated[9])).toBeCloseTo(distance(p[0], p[9]), 6);
});
test("anchor and layer corrections keep their reference points and distinguish a false clasp", () => {
  const { scene } = scratch();
  const [a] = scene.figures;
  const resized = resizeRig(a.rig, 0, 1.75);
  expect(distance(landmarks(resized)[0], landmarks(a.rig)[0])).toBeLessThan(
    1e-8,
  );
  expect(layer(a.rig, scene.camera, 0.001).scale).toBe(0.1);
  expect(layer(a.rig, scene.camera, 100).scale).toBe(5);
  const b = template("B");
  scene.figures.push(b);
  expect(separatedHands(scene)).toBe(false);
  b.rig = layer(b.rig, scene.camera, 1.3);
  expect(separatedHands(scene)).toBe(true);
  for (const i of [15, 16]) b.rig.slots[i].hidden = true;
  expect(separatedHands(scene)).toBe(false);
});
test("a clipped pelvis does not block dragging the visible part of a bone", () => {
  const { scene } = scratch(),
    rig = scene.figures[0].rig;
  const [x, y, z] = landmarks(rig)[0];
  scene.camera = {
    mode: "custom",
    position: [x, y, z - 0.08],
    orientation: [0, 1, 0, 0],
    fov: 45,
  };
  const { segments, segmentDepths } = projectScene(scene)[0];
  expect(segments.length).toBeGreaterThan(0);
  const [u, v] = segments[0];
  const depth = depthOnSegment(segments[0], segmentDepths[0], u, v);
  const result = move(rig, -1, scene, 8, 0, 0, depth);
  expect(result.unreachable).toBe(false);
  expect(result.rig.root[0]).toBeLessThan(x);
  expect(result.rig.root[2]).toBe(rig.root[2]);
});
test("the clipped near endpoint stays draggable", () => {
  const { scene } = scratch(),
    rig = scene.figures[0].rig;
  const [x, y, z] = landmarks(rig)[0];
  scene.camera = {
    mode: "custom",
    position: [x + 0.0018, y + 0.0018, z + 0.009],
    orientation: [0, 0, 0, 1],
    fov: 45,
  };
  const { segments, segmentDepths } = projectScene(scene)[0];
  const [u, v] = segments[0];
  const depth = depthOnSegment(segments[0], segmentDepths[0], u, v);
  expect(depth).toBeCloseTo(0.01, 8);
  expect(move(rig, -1, scene, 8, 0, 0, depth).rig.root[0]).toBeGreaterThan(
    rig.root[0],
  );
});

test("a pending crop cannot reattach to a manual scene after Undo", () => {
  const { scene } = scratch();
  expect(editScene(scene, { photoCrop: { left: 2, top: 1, size: 32 } })).toBe(
    scene,
  );
});
import {
  placeObject,
  groupObjects,
  splitObject,
  slide,
} from "../../apps/web/src/poseObjects.js";
import { buildSolid, project, axis, transformObject } from "@genny/pose3d";
test("placement, group and split preserve world geometry, undo restores bindings", () => {
  const m = scratch(),
    s = m.scene;
  const a = placeObject(s, "cube")!;
  expect(project(s, a.parts[0].position, 512).x).toBeCloseTo(384);
  const b = placeObject({ ...s, objects: [a] }, "cylinder")!;
  expect(project(s, b.parts[0].position, 512).x).toBeCloseTo(128);
  const objects = [a, b],
    ids = [b.id, a.id];
  expect(groupObjects(objects, ids, " ")).toBeUndefined();
  const { group } = groupObjects(objects, ids, "gun")!;
  const meshes = objects.flatMap((o) => o.parts.map(buildSolid));
  expect(group.parts.map(buildSolid)).toEqual(meshes);
  expect(splitObject(group).flatMap((o) => o.parts.map(buildSolid))).toEqual(
    meshes,
  );
  const before = assign(
    { ...m, scene: { ...s, objects } },
    s.figures[0].id,
    crypto.randomUUID(),
  );
  const h = transition(
    { now: before, past: [] },
    { ...before, scene: { ...s, objects: [group] } },
  );
  expect(h.past[0]).toEqual(before);
  expect(slide(h.now.scene, group.parts[0].id, 20, 0)![0].parts[1]).toEqual(
    group.parts[1],
  );
  expect(
    equivalent(h.now, {
      ...h.now,
      scene: { ...s, objects: [{ ...group, label: "other" }] },
    }),
  ).toBe(false);
  const forward = transformObject(group, {
    turn: axis([0, 1, 0], Math.PI / 12),
  })!;
  const restored = transformObject(forward, {
    turn: axis([0, 1, 0], -Math.PI / 12),
  })!;
  expect(
    equivalent(h.now, { ...h.now, scene: { ...s, objects: [restored] } }),
  ).toBe(true);
});
import { compose } from "@genny/pose3d";
test("rounded ray exit still places a shape inside the boundary", () => {
  const s = scratch().scene;
  s.camera = {
    mode: "custom",
    position: [98.02418719654582, -2.7809849129379316, 1.0646994443888091],
    orientation: compose(
      axis([0, 1, 0], -1.3341337093932393),
      axis([1, 0, 0], -0.15199049724303748),
    ),
    fov: 45,
  };
  const p = placeObject(s, "cube")!.parts[0].position;
  expect(p[0]).toBeLessThanOrEqual(100);
  expect(project(s, p, 512).x).toBeCloseTo(384);
});

test.each(Array.from({ length: 33 }, (_, i) => i))(
  "editing landmark %i moves it without translating the figure",
  (index) => {
    const draft = scratch();
    const { scene } = draft;
    const other = template("B");
    scene.figures.push(other);
    const [figure] = scene.figures;
    const before = structuredClone(draft);
    const { rig } = move(figure.rig, index, scene, 10, 6);
    expect(rig.root).toEqual(figure.rig.root);
    expect(rig.orientation).toEqual(figure.rig.orientation);
    expect(rig.lengths).toEqual(figure.rig.lengths);
    expect(rig.scale).toBe(figure.rig.scale);
    expect(FigureRig.safeParse(rig).success).toBe(true);
    expect(
      distance(landmarks(rig)[index], landmarks(figure.rig)[index]),
    ).toBeGreaterThan(1e-7);
    const next = transition(
      { now: draft, past: [] },
      { ...draft, scene: { ...scene, figures: [{ ...figure, rig }, other] } },
    );
    expect(next.past).toEqual([before]);
    expect(next.now.scene.figures[1]).toEqual(before.scene.figures[1]);
  },
);

test("shoulder edits leave pelvis and opposite arm fixed, and only -1 translates", () => {
  const { scene } = scratch(),
    { rig } = scene.figures[0];
  const before = landmarks(rig);
  const after = landmarks(move(rig, 11, scene, 0, -25).rig);
  for (const i of [12, 14, 16, 23, 24]) expect(after[i]).toEqual(before[i]);
  expect(move(rig, 11, scene, 10, 0).unreachable).toBe(true);
  expect(move(rig, 11, scene, 10, 0).rig).toBe(rig);
  expect(() => move(rig, -2, scene, 10, 0)).toThrow();
  expect(() => move(rig, 33, scene, 10, 0)).toThrow();
});

test("a folded elbow cannot pull the wrist away during a pole edit", () => {
  const rig = neutralRig();
  aim(rig, 13, add(landmarks(rig)[11], [0, -1, 0]));
  aim(rig, 15, add(landmarks(rig)[13], [0, 1, 0]));
  const result = move(rig, 13, scratch().scene, 12, 8);
  expect(result.unreachable).toBe(true);
  expect(landmarks(result.rig)[15]).toEqual(landmarks(rig)[15]);
});

test.each([11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28])(
  "fit joint %i follows the pointer while neighbors stay pinned",
  (i) => {
    const { scene } = scratch();
    const rig = neutralRig();
    const before = landmarks(rig);
    const dx = i % 2 ? 16 : -16;
    const result = move(rig, i, scene, dx, 6, 0, undefined, true);
    FigureRig.parse(result.rig);
    const after = landmarks(result.rig);
    expect(result.unreachable).toBe(false);
    const a = project(scene, before[i], 512),
      b = project(scene, after[i], 512);
    expect(b.x - a.x).toBeCloseTo(dx, 5);
    expect(b.y - a.y).toBeCloseTo(6, 5);
    for (const [j, p] of before.entries())
      if (i !== j) expect(distance(p, after[j])).toBeLessThan(1e-7);
  },
);
test("fitting the nose translates the face as a unit", () => {
  const rig = neutralRig();
  const before = landmarks(rig);
  const after = landmarks(
    move(rig, 0, scratch().scene, 32, 6, 0, undefined, true).rig,
  );
  expect(after[0][0]).toBeGreaterThan(before[0][0]);
  for (let i = 1; i <= 10; i++)
    expect(distance(after[0], after[i])).toBeCloseTo(
      distance(before[0], before[i]),
      7,
    );
});
