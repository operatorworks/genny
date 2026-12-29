import { z } from "zod";
const unit = z.number().min(0).max(1),
  side = z.int().positive().max(25000000),
  hash = z.string().regex(/^[a-f0-9]{64}$/),
  count = z.int().min(1).max(3);
const joint = z.strictObject({
  x: unit,
  y: unit,
  confidence: unit,
  visible: z.boolean(),
  edited: z.boolean(),
});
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
  joints: z.array(joint.nullable()).length(33),
});
export const PoseScene = z
  .strictObject({
    version: z.literal(1),
    fit: z.literal("contain"),
    width: side,
    height: side,
    origin: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("manual") }),
      z.strictObject({
        kind: z.literal("photo"),
        assetId: z.uuid(),
        hash,
        detectorRevision: z.string().trim().min(1).max(128),
      }),
    ]),
    expectedCount: count.optional(),
    seat: z
      .strictObject({ left: unit, right: unit, top: unit, floor: unit })
      .refine((s) => s.left < s.right && s.top < s.floor)
      .optional(),
    foreground: z
      .strictObject({ left: unit, right: unit, top: unit, bottom: unit })
      .refine((r) => r.left < r.right && r.top < r.bottom)
      .optional(),
    figures: z.array(figure).min(1).max(3),
    order: z.array(z.uuid()).min(1).max(3),
  })
  .refine(
    ({ width, height, figures, order, expectedCount }) =>
      width * height <= 25000000 &&
      (!expectedCount || expectedCount === figures.length) &&
      order.length === figures.length &&
      new Set(order).size === order.length &&
      new Set(figures.map((f) => f.id)).size === figures.length &&
      new Set(figures.map((f) => f.label)).size === figures.length &&
      figures.every(
        (f) =>
          order.includes(f.id) &&
          [11, 12, 23, 24].every((i) => f.joints[i]?.visible),
      ),
    "Check torso joints, figure identities and depth order.",
  );
export type PoseScene = z.infer<typeof PoseScene>;
const direction = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\r\n]+$/)
  .optional();
export const Mapped = z
  .strictObject({
    scene: PoseScene,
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
      .min(1)
      .max(3),
  })
  .refine(
    ({ scene, bindings: b }) =>
      b.length === scene.figures.length &&
      new Set(b.map((x) => x.characterAssetId)).size === b.length &&
      scene.figures.every((f) => b.some((x) => x.figureId === f.id)),
  );
export type Mapped = z.infer<typeof Mapped>;
const rect = z.strictObject({
  left: z.int().nonnegative(),
  top: z.int().nonnegative(),
  width: side,
  height: side,
});
export const Board = z.strictObject({
  kind: z.literal("board"),
  preparedHash: hash,
  width: side,
  height: side,
  renderer: z.enum([
    "board-v1",
    "composition-v2",
    "composition-v3",
    "composition-v4",
    "composition-v5",
    "composition-v6",
    "composition-v7",
    "composition-v8",
  ]),
  geometryHash: hash,
  guide: rect,
  scale: z.number().positive(),
  offsetX: z.number(),
  offsetY: z.number(),
  k: z.number().positive(),
  cells: z.array(rect).min(1).max(3),
  targets: z
    .array(
      z.strictObject({
        figureId: z.uuid(),
        points: z
          .array(z.tuple([z.number(), z.number()]).nullable())
          .length(33),
      }),
    )
    .min(1)
    .max(3),
});
export type Board = z.infer<typeof Board>;

export const PoseRequest = z.strictObject({
  assetId: z.uuid(),
  expectedCount: count.optional(),
});
export const Candidates = z.array(z.array(joint.nullable()).length(33)).max(4);
export const Extraction = z.strictObject({
  width: side,
  height: side,
  origin: z.strictObject({
    kind: z.literal("photo"),
    assetId: z.uuid(),
    hash,
    detectorRevision: z.string(),
  }),
  candidates: z
    .array(figure.pick({ id: true, joints: true }))
    .min(1)
    .max(4),
  warnings: z.array(z.string()),
});
export type Extraction = z.infer<typeof Extraction>;
