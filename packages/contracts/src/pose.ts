import {
  position,
  rotation,
  CustomCamera,
  near,
  far,
  FigureRig,
  ShotCamera,
  PhotoCrop,
  Samples,
} from "./rig.js";
import { z } from "zod";
const unit = z.number().min(0).max(1),
  side = z.int().positive().max(25000000),
  hash = z.string().regex(/^[a-f0-9]{64}$/),
  count = z.int().min(1).max(3);
export const bones = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 7],
  [0, 4],
  [4, 5],
  [5, 6],
  [6, 8],
  [9, 10],
  [11, 12],
  [11, 13],
  [13, 15],
  [15, 17],
  [15, 19],
  [15, 21],
  [17, 19],
  [12, 14],
  [14, 16],
  [16, 18],
  [16, 20],
  [16, 22],
  [18, 20],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [27, 29],
  [29, 31],
  [27, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [30, 32],
  [28, 32],
] as const;
const figure = z.strictObject({
  id: z.uuid(),
  label: z.enum(["A", "B", "C"]),
  rig: FigureRig,
});
export const partLimit = 12;
const objectName = z
  .string()
  .regex(/^[^\p{Cc}\u2028\u2029]*$/u)
  .trim()
  .min(1)
  .max(60);
const dimension = z.number().min(0.01).max(10);
export const SolidPart = z.strictObject({
  id: z.uuid(),
  name: objectName,
  shape: z.enum(["cube", "sphere", "cylinder"]),
  position,
  orientation: rotation,
  size: z.tuple([dimension, dimension, dimension]),
});
export type SolidPart = z.infer<typeof SolidPart>;
export const SceneObject = z
  .strictObject({
    id: z.uuid(),
    label: objectName,
    parts: z.array(SolidPart).min(1).max(partLimit),
  })
  .refine((o) => o.parts.length !== 1 || o.parts[0].name === o.label);
export type SceneObject = z.infer<typeof SceneObject>;
const commonScene = {
  objects: z.array(SceneObject).min(1).max(partLimit).optional(),
  version: z.literal(2),
  width: side,
  height: side,
  expectedCount: count.optional(),
  seat: z
    .strictObject({ left: unit, right: unit, top: unit, floor: unit })
    .refine((s) => s.left < s.right && s.top < s.floor)
    .optional(),
  foreground: z
    .strictObject({ left: unit, right: unit, top: unit, bottom: unit })
    .refine((r) => r.left < r.right && r.top < r.bottom)
    .optional(),
  figures: z.array(figure).max(3),
};
export const DraftScene = z
  .union([
    z.strictObject({
      ...commonScene,
      origin: z.strictObject({ kind: z.literal("manual") }),
      camera: CustomCamera,
      photoCrop: z.never().optional(),
    }),
    z.strictObject({
      ...commonScene,
      origin: z.strictObject({
        kind: z.literal("photo"),
        assetId: z.uuid(),
        hash,
        detectorRevision: z.string().trim().min(1).max(128),
      }),
      camera: ShotCamera,
      photoCrop: PhotoCrop,
    }),
  ])
  .refine(({ figures, objects = [] }) => {
    const parts = objects.flatMap((o) => o.parts);
    const items = [...figures, ...objects, ...parts];
    return (
      parts.length <= partLimit &&
      new Set(items.map((i) => i.id)).size === items.length
    );
  }, "Check object count and identities.")
  .refine(
    ({ width, height, figures, photoCrop: c }) =>
      width * height <= 25000000 &&
      new Set(figures.map((f) => f.id)).size === figures.length &&
      new Set(figures.map((f) => f.label)).size === figures.length &&
      (!c || (c.left + c.size <= width && c.top + c.size <= height)),
    "Check figure identities and photo crop.",
  );
export const PoseScene = DraftScene.refine(
  ({ figures, expectedCount }) =>
    figures.length > 0 && (!expectedCount || figures.length === expectedCount),
  "Check the number of figures.",
);
export type PoseScene = z.infer<typeof PoseScene>;
const direction = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\r\n]+$/)
  .optional();
export const PoseDraft = z
  .strictObject({
    scene: DraftScene,
    bindings: z
      .array(
        z.strictObject({
          figureId: z.uuid(),
          characterAssetId: z.uuid(),
          overrides: z
            .strictObject({
              face: direction,
              hair: direction,
              body: direction,
              outfit: direction,
            })
            .optional(),
        }),
      )
      .max(3),
  })
  .refine(
    ({ scene, bindings: b }) =>
      new Set(b.map((x) => x.figureId)).size === b.length &&
      new Set(b.map((x) => x.characterAssetId)).size === b.length &&
      b.every((x) => scene.figures.some((f) => f.id === x.figureId)),
  );
export type PoseDraft = z.infer<typeof PoseDraft>;
export const Mapped = PoseDraft.safeExtend({ scene: PoseScene }).refine(
  ({ scene, bindings }) => scene.figures.length === bindings.length,
);
export type Mapped = z.infer<typeof Mapped>;
const rect = z.strictObject({
  left: z.int().nonnegative(),
  top: z.int().nonnegative(),
  width: side,
  height: side,
});
export const BOARD_RENDERER = "composition-v9";
const endpoint = z.strictObject({
  figureId: z.uuid(),
  joint: z.union([z.literal(11), z.literal(12), z.literal(15), z.literal(16)]),
});
export const Board = z
  .strictObject({
    kind: z.literal("board"),
    preparedHash: hash,
    width: side,
    height: side,
    renderer: z.literal(BOARD_RENDERER),
    geometryHash: hash,
    guide: rect,
    scale: z.number().positive(),
    offsetX: z.number(),
    offsetY: z.number(),
    k: z.number().positive(),
    cells: z.array(rect).min(1).max(3),
    contacts: z
      .array(
        z.strictObject({
          kind: z.enum(["clasp", "shoulder"]),
          a: endpoint,
          b: endpoint,
          visible: endpoint,
        }),
      )
      .max(36),
    targets: z
      .array(
        z.strictObject({
          figureId: z.uuid(),
          depth: z.array(z.number().nullable()).length(33),
          visibility: z
            .array(z.enum(["visible", "occluded", "outside", "hidden"]))
            .length(33),
          segments: z
            .array(z.tuple([z.number(), z.number(), z.number(), z.number()]))
            .max(bones.length),
          shirt: z.boolean(),
          trousers: z.boolean(),
          points: z
            .array(z.tuple([z.number(), z.number()]).nullable())
            .length(33),
        }),
      )
      .min(1)
      .max(3),
  })
  .refine((b) => {
    const { width, height, k, targets, cells, guide } = b,
      side = width / k;
    if (
      !Number.isFinite(side) ||
      side <= 0 ||
      width !== height ||
      width * height > 25000000 ||
      guide.left ||
      guide.top ||
      guide.width !== width ||
      guide.height !== height ||
      cells.length !== targets.length ||
      new Set(targets.map((t) => t.figureId)).size !== targets.length
    )
      return false;
    if (
      !cells.every(
        (c) => c.left + c.width <= width && c.top + c.height <= height,
      )
    )
      return false;
    if (
      !targets.every(
        (t) =>
          t.points.every((p, i) =>
            p
              ? (t.visibility[i] === "visible" ||
                  t.visibility[i] === "occluded") &&
                p.every((x) => x >= 0 && x < side) &&
                t.depth[i] != null &&
                t.depth[i]! >= near &&
                t.depth[i]! <= far
              : (t.visibility[i] === "outside" ||
                  t.visibility[i] === "hidden") &&
                t.depth[i] === null,
          ) &&
          t.segments.every((s) =>
            s.every((n) => n >= -1e-6 && n <= side + 1e-6),
          ),
      )
    )
      return false;
    return b.contacts.every(
      ({ a, b, kind, visible }) =>
        a.figureId !== b.figureId &&
        a.joint >= 15 &&
        visible.joint >= 15 &&
        (kind === "clasp" ? b.joint >= 15 : b.joint <= 12) &&
        [a, b].every(
          (e) =>
            targets.find((t) => t.figureId === e.figureId)?.points[e.joint],
        ) &&
        [a, b].some(
          (e) => e.joint === visible.joint && e.figureId === visible.figureId,
        ),
    );
  });
export type Board = z.infer<typeof Board>;

export const PoseRequest = z.strictObject({
  assetId: z.uuid(),
  expectedCount: count.optional(),
});
export const Candidates = z.array(Samples).max(4);
export const Extraction = z
  .strictObject({
    width: side,
    height: side,
    origin: z.strictObject({
      kind: z.literal("photo"),
      assetId: z.uuid(),
      hash,
      detectorRevision: z.string(),
    }),
    candidates: z
      .array(z.strictObject({ id: z.uuid(), joints: Samples }))
      .max(4),
    warnings: z.array(z.string()),
  })
  .refine(
    (e) =>
      e.width * e.height <= 25000000 &&
      new Set(e.candidates.map((c) => c.id)).size === e.candidates.length,
  );
export type Extraction = z.infer<typeof Extraction>;
