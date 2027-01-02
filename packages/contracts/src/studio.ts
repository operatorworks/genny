import { photoTransform } from "./rig.js";
import { Mapped, Board, PoseScene } from "./pose.js";
export * from "./pose.js";
import { z } from "zod";
export const roles = ["character", "scene", "outfit", "object"] as const;
export const libraryRoles = [
  ...roles,
  "pose",
  "prompt-reference",
  "image",
] as const;
export const Role = z.enum(libraryRoles);
export type Role = z.infer<typeof Role>;
export const base = "qwen-image-21",
  turbo = "qwen-image-21-turbo-heretic";
export const Model = z.enum([base, turbo]);
export const id = z.uuid(),
  name = z.string().trim().min(1).max(120),
  hash = z.string().regex(/^[a-f0-9]{64}$/);
export const CreatePose = z.strictObject({ id, name, scene: PoseScene });
export type CreatePose = z.infer<typeof CreatePose>;
export const SavedPose = CreatePose.extend({
  revision: z.int().positive(),
  archived: z.boolean(),
});
export type SavedPose = z.infer<typeof SavedPose>;
export const PoseChange = SavedPose.omit({ id: true })
  .partial({ name: true, scene: true, archived: true })
  .refine((c) => Object.keys(c).length > 1);
export type PoseChange = z.infer<typeof PoseChange>;
const positive = z.int().positive(),
  count = z.int().min(0).max(10);
const entry = { id, name, archived: z.boolean() };
export function normalizeSearch(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
export const ImageTags = z
  .array(
    z
      .string()
      .transform(normalizeSearch)
      .pipe(
        z
          .string()
          .min(1)
          .max(40)
          .regex(/^[^,]+$/u),
      ),
  )
  .transform((tags) => [...new Set(tags)].sort())
  .pipe(z.array(z.string()).max(20));
export const ImageUse = z.strictObject({
  role: z.enum(["character", "pose", "prompt-reference"]),
  restore: z.boolean().optional(),
});
export type ImageUse = z.infer<typeof ImageUse>;
const assetFields = {
  ...entry,

  width: positive,
  height: positive,
  imageUrl: z.string().regex(/^\/api\/v1\/assets\/[a-f0-9-]+\/image$/),
};
export const ImageAsset = z.strictObject({
  ...assetFields,
  role: z.literal("image"),
  tags: ImageTags,
});
export type ImageAsset = z.infer<typeof ImageAsset>;
const referenceAsset = z.strictObject({
  ...assetFields,
  role: Role.exclude(["image"]).or(z.literal("output")),
});
export const Asset = z.union([referenceAsset, ImageAsset]);
export type Asset = z.infer<typeof Asset>;
export const promptRoles = [
  "general",
  "outfit",
  "body",
  "expression",
  "composition",
  "style",
  "lighting",
  "hair",
  "object",
  "palette",
] as const;
export const referencePromptRoles = promptRoles.filter(
  (role) => role !== "style",
);
export const PromptRole = z.enum(promptRoles);
export type PromptRole = z.infer<typeof PromptRole>;
export function roleName(role: string) {
  return role === "style"
    ? "Artistic style"
    : role[0].toUpperCase() + role.slice(1);
}
export const SavedPrompt = z.strictObject({
  ...entry,
  role: PromptRole.default("general"),
  sourceAssetId: id.optional(),
  text: z.string().trim().min(1).max(2048),
});
export type SavedPrompt = z.infer<typeof SavedPrompt>;
export const StyleSelection = z.strictObject({
  // Zod's string limits count code points, the editor counts UTF-16 units.
  name: name.refine((value) => value.length <= 120),
  text: SavedPrompt.shape.text.refine((value) => value.length <= 2048),
});
export type StyleSelection = z.infer<typeof StyleSelection>;
export const CharacterProfile = z.strictObject({
  ...entry,
  characterId: id,
  bodyPromptId: id.optional(),
  hairPromptId: id.optional(),
  outfit: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("image"), assetId: id }),
      z.strictObject({ kind: z.literal("text"), promptId: id }),
    ])
    .optional(),
});
export type CharacterProfile = z.infer<typeof CharacterProfile>;
export const CreateCharacterProfile = CharacterProfile.omit({
  id: true,
  archived: true,
});
export type CreateCharacterProfile = z.infer<typeof CreateCharacterProfile>;
export const Directives = z
  .array(z.string().trim().min(1).max(2048))
  .length(4)
  .refine((a) => new Set(a).size === 4);
export const RecipeDraft = z
  .strictObject({
    mapped: Mapped.optional(),
    style: StyleSelection.optional(),
    model: Model,
    character: z.array(id).max(9),
    scene: z.array(id).max(9),
    outfit: z.array(id).max(1).optional(),
    object: z.array(id).max(1).optional(),
    savedPromptIds: z.array(id).max(64),
    freeText: z.string().max(2048),
    directives: Directives.optional(),
  })
  .refine(
    (d) =>
      !d.mapped ||
      (d.model === turbo &&
        !d.style &&
        !d.directives &&
        !d.savedPromptIds.length &&
        roles.every((r) => !d[r]?.length)),
  );
export type RecipeDraft = z.infer<typeof RecipeDraft>;
export function imageIds(draft: RecipeDraft, role: (typeof roles)[number]) {
  return draft[role] ?? [];
}
const newDraft = RecipeDraft;
const branch = { parentOutputId: id, draft: newDraft.refine((d) => !d.mapped) };
export const gripCropSize = 112,
  gripRadius = 28,
  gripFeather = 7;
type Mask = { left: number; top: number; radius?: number };
// All crops have identical dimensions, so origin separation equals center separation.
export function gripMasksOverlap(a: Mask, b: Mask) {
  return (
    Math.hypot(a.left - b.left, a.top - b.top) <
    (a.radius ?? gripRadius) + (b.radius ?? gripRadius)
  );
}
const GripRegion = z.strictObject({
  mirror: z.literal(true).optional(),
  left: z
    .int()
    .min(0)
    .max(512 - gripCropSize),
  top: z
    .int()
    .min(0)
    .max(512 - gripCropSize),
  size: z.literal(gripCropSize),
});
export const Command = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("grid"), draft: newDraft }),
  z.strictObject({
    kind: z.literal("reroll"),
    batchId: id,
    directives: Directives.optional(),
  }),
  z.strictObject({ kind: z.literal("vary"), ...branch }),
  z.strictObject({
    kind: z.literal("refine"),
    region: GripRegion.optional(),
    ...branch,
    instruction: z.string().trim().min(1).max(2048),
  }),
]);
export type Command = z.infer<typeof Command>;
export const Settings = z.strictObject({
  width: positive,
  height: positive,
  steps: positive,
  seed: z.int().nonnegative(),
});
export const QualifiedProfile = z.strictObject({
  id,
  model: Model,
  action: z.enum(["edit", "generate"]),
  count,
  settings: Settings.optional(),
  maxBytes: z.int().nonnegative(),
  maxPromptBytes: positive,
  revision: hash,
  available: z.boolean(),
  reason: z.string().optional(),
});
export type QualifiedProfile = z.infer<typeof QualifiedProfile>;
const reference = z.strictObject({ asset: referenceAsset, hash });
export const RecipeSnapshot = z
  .strictObject({
    draft: RecipeDraft,
    region: GripRegion.optional(),
    prompts: z.array(SavedPrompt),
    text: z.string(),
    instruction: z.string().optional(),
    inputs: z
      .array(
        z.union([
          reference.extend({ kind: z.literal("asset"), preparedHash: hash }),
          Board,
        ]),
      )
      .max(10),
    characters: z.array(reference).min(1).max(3).optional(),
    settings: Settings,
    profileId: id,
    revision: hash,
    directives: Directives.or(z.tuple([])),
  })
  .refine((s) => {
    const m = s.draft.mapped,
      b = s.inputs[0];
    if (
      s.region &&
      (m ||
        s.draft.model !== turbo ||
        s.inputs.length !== 1 ||
        b.kind !== "asset" ||
        b.asset.role !== "output" ||
        b.asset.width !== 512 ||
        b.asset.height !== 512 ||
        s.directives.length !== 0 ||
        !s.instruction)
    )
      return false;
    if (!m) return !s.characters && s.inputs.every((i) => i.kind === "asset");
    const crop =
      m.scene.camera.mode === "photo" ? m.scene.photoCrop : undefined;
    if (m.scene.camera.mode === "photo" && !crop) return false;
    const transform = photoTransform(s.settings.width, crop);
    return (
      s.inputs.length === 1 &&
      b.kind === "board" &&
      !s.prompts.length &&
      !s.directives.length &&
      s.instruction === undefined &&
      !!s.text.trim() &&
      s.characters?.length === m.bindings.length &&
      b.width / b.k === s.settings.width &&
      s.settings.height === s.settings.width &&
      b.scale === transform.scale &&
      b.offsetX === transform.offsetX &&
      b.offsetY === transform.offsetY &&
      b.cells.length === m.bindings.length &&
      b.targets.length === m.bindings.length &&
      new Set(s.characters.map((c) => c.hash)).size === m.bindings.length &&
      s.characters.every(
        ({ asset }, i) =>
          asset.role === "character" &&
          asset.id === m.bindings[i]?.characterAssetId &&
          b.targets[i]?.figureId === m.bindings[i]?.figureId &&
          m.scene.figures[i]?.id === b.targets[i]?.figureId,
      )
    );
  });
export type RecipeSnapshot = z.infer<typeof RecipeSnapshot>;
export const JobState = z.enum([
  "queued",
  "dispatching",
  "running",
  "succeeded",
  "interrupted",
  "failed",
  "cancelled",
]);
export type JobState = z.infer<typeof JobState>;
export function canRetryState(state: JobState) {
  return state === "failed" || state === "interrupted" || state === "cancelled";
}
export const Attempt = z.strictObject({
  id,
  state: JobState,
  cancelRequested: z.boolean().default(false),
  effectivePrompt: z.string(),
  reason: z.string().optional(),
});
export type Attempt = z.infer<typeof Attempt>;
export const Slot = z.strictObject({
  index: z.int().min(0).max(3),
  attempts: z.array(Attempt).min(1),
  outputId: id.optional(),
});
export type Slot = z.infer<typeof Slot>;
export const Batch = z
  .strictObject({
    id,
    sourceBatchId: id.optional(),
    parentOutputId: id.optional(),
    kind: z.enum(["grid", "vary", "reroll", "refine"]),
    snapshot: RecipeSnapshot,
    revision: positive,
    createdAt: z.iso.datetime(),
    slots: z.array(Slot),
    status: z.enum(["active", "partial", "complete", "failed", "cancelled"]),
  })
  .refine(
    (b) =>
      (!b.snapshot.region ||
        (b.kind === "refine" &&
          b.snapshot.inputs[0]?.kind === "asset" &&
          b.snapshot.inputs[0].asset.id === b.parentOutputId)) &&
      b.slots.length ===
        (b.kind === "refine" || b.snapshot.draft.mapped ? 1 : 4) &&
      (!b.snapshot.draft.mapped ||
        ((b.kind === "grid" || b.kind === "reroll") &&
          !b.parentOutputId &&
          b.slots.every((s) =>
            s.attempts.every((a) => a.effectivePrompt === b.snapshot.text),
          ))) &&
      b.slots.every((s, i) => s.index === i),
  );
export type Batch = z.infer<typeof Batch>;
export const StudioEvent = z.union([
  z.strictObject({ batchId: id, revision: positive }),
  z.strictObject({ taskId: id, revision: positive }),
]);
export type StudioEvent = z.infer<typeof StudioEvent>;
export const Preview = z.strictObject({
  directives: RecipeSnapshot.shape.directives,
  mapped: Board.safeExtend({ png: z.base64() }).optional(),
  effectivePrompts: z.array(z.string()),
  remainingBytes: z.array(z.int().nonnegative()),
  revision: hash,
  digest: hash,
});
export type Preview = z.infer<typeof Preview>;
export const Submit = z.strictObject({
  command: Command,
  directives: Preview.shape.directives,
  expectedRevision: hash,
  digest: hash,
});
export type Submit = z.infer<typeof Submit>;
export type Page<T> = { items: T[]; cursor?: number };
export const imageUrl = (id: string) => "/api/v1/assets/" + id + "/image";

export const JobView = z.enum(["active", "review", "recent"]);
export type JobView = z.infer<typeof JobView>;
export const JobKind = z.enum(["generate", "describe"]);
export type JobKind = z.infer<typeof JobKind>;
const job = {
  id,
  state: JobState,
  cancelRequested: z.boolean(),
  createdAt: z.iso.datetime(),
  origin: z.string(),
  dispatchSeq: positive,
  waitReason: z.string().optional(),
  nextAt: z.iso.datetime().optional(),
  reason: z.string().optional(),
};
const generation = z.strictObject({
  ...job,
  kind: z.literal("generate"),
  batchId: id,
  slot: Slot.shape.index,
  ordinal: z.int().nonnegative(),
});
const description = z.strictObject({
  ...job,
  kind: z.literal("describe"),
  assetId: id,
  target: PromptRole,
  retryable: z.boolean(),
  successorId: id.optional(),
  review: z.enum(["none", "pending", "saved"]),
});
export const JobSummary = z.discriminatedUnion("kind", [
  generation,
  description,
]);
export type JobSummary = z.infer<typeof JobSummary>;
export const ReviewEdit = z.strictObject({
  revision: positive,
  name,
  text: SavedPrompt.shape.text,
});
export type ReviewEdit = z.infer<typeof ReviewEdit>;
export const JobDetail = z.discriminatedUnion("kind", [
  generation,
  description.extend({
    revision: positive,
    generatedText: z.string().optional(),
    editedText: SavedPrompt.shape.text.optional(),
    editedName: name.optional(),
    savedPromptId: id.optional(),
  }),
]);
export type JobDetail = z.infer<typeof JobDetail>;
export * from "./rig.js";
