import { z } from "zod";
export const vec3 = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3 = z.infer<typeof vec3>;
export const position = vec3.refine((v) => v.every((x) => Math.abs(x) <= 100));
export const rotation = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine((q) => Math.abs(Math.hypot(...q) - 1) < 1e-6);
export type Quat = z.infer<typeof rotation>;
const unit = z.number().min(0).max(1);
export const Observation = z.strictObject({
  x: z.number(),
  y: z.number(),
  confidence: unit,
  world: vec3.optional(),
});
export type Observation = z.infer<typeof Observation>;
export const Samples = z.array(Observation.nullable()).length(33);
export const anchors = [11, 12, 23, 24];
// Internal attachment indices follow the 33 MediaPipe landmarks.
export const pelvis = 33,
  chest = 34,
  neck = 35;
export const templateLengths = [
  0.105, 0.105, 0.104, 0.102, 0.105, 0.104, 0.102, 0.092, 0.092, 0.11, 0.11,
  0.19, 0.19, 0.31, 0.31, 0.27, 0.27, 0.127, 0.127, 0.155, 0.155, 0.097, 0.097,
  0.105, 0.105, 0.43, 0.43, 0.43, 0.43, 0.086, 0.086, 0.188, 0.188, 0, 0.51,
  0.19,
];
export const FigureRig = z.strictObject({
  template: z.literal(1),
  root: position,
  orientation: rotation,
  scale: z.number().min(0.1).max(5),
  lengths: z
    .array(z.number())
    .length(36)
    .refine((a) =>
      a.every(
        (n, i) => n >= templateLengths[i] * 0.5 && n <= templateLengths[i] * 2,
      ),
    ),
  rotations: z.array(rotation).length(36),
  slots: z
    .array(
      z.strictObject({
        observation: Observation.optional(),
        confidence: unit,
        provenance: z.enum(["estimated", "edited", "detected"]),
        hidden: z.boolean(),
      }),
    )
    .length(33)
    .refine((s) => anchors.every((i) => !s[i]?.hidden)),
});
export type FigureRig = z.infer<typeof FigureRig>;
export const CustomCamera = z.strictObject({
  mode: z.literal("custom"),
  position,
  orientation: rotation,
  fov: z.number().min(10).max(100),
});
export type CustomCamera = z.infer<typeof CustomCamera>;
export const ShotCamera = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("photo") }),
  CustomCamera,
]);
export type ShotCamera = z.infer<typeof ShotCamera>;
export const PhotoCrop = z.strictObject({
  left: z.number().nonnegative(),
  top: z.number().nonnegative(),
  size: z.number().min(1),
});
export type PhotoCrop = z.infer<typeof PhotoCrop>;

export const near = 0.01,
  far = 100,
  photoFov = 45;

export function photoTransform(side: number, crop?: PhotoCrop) {
  if (!crop) return { scale: 1, offsetX: 0, offsetY: 0 };
  const scale = side / crop.size;
  return { scale, offsetX: -crop.left * scale, offsetY: -crop.top * scale };
}
