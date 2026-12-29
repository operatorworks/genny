import { z } from "zod";
export const roles = ["character", "pose", "scene"] as const;
export const libraryRoles = [...roles, "prompt-reference"] as const;
export const Role = z.enum(libraryRoles);
export type Role = z.infer<typeof Role>;
export const base = "qwen-image-21",
  turbo = "qwen-image-21-turbo-heretic";
export const Model = z.enum([base, turbo]);
export const id = z.uuid(),
  name = z.string().trim().min(1).max(120),
  hash = z.string().regex(/^[a-f0-9]{64}$/);
const positive = z.int().positive(),
  count = z.int().min(0).max(10);
const entry = { id, name, archived: z.boolean() };
export const Asset = z.strictObject({
  ...entry,
  role: Role.or(z.literal("output")),
  width: positive,
  height: positive,
  imageUrl: z.string().regex(/^\/api\/v1\/assets\/[a-f0-9-]+\/image$/),
});
export type Asset = z.infer<typeof Asset>;
export const SavedPrompt = z.strictObject({
  ...entry,
  text: z.string().trim().min(1).max(2048),
});
export type SavedPrompt = z.infer<typeof SavedPrompt>;
export const Directives = z
  .array(z.string().trim().min(1).max(2048))
  .length(4)
  .refine((a) => new Set(a).size === 4);
export const RecipeDraft = z.strictObject({
  model: Model,
  character: z.array(id).max(9),
  pose: z.array(id).max(9),
  poseMode: z.enum(["guide", "photo"]).optional(),
  scene: z.array(id).max(9),
  savedPromptIds: z.array(id).max(64),
  freeText: z.string().max(2048),
  directives: Directives.optional(),
});
export type RecipeDraft = z.infer<typeof RecipeDraft>;
const branch = { parentOutputId: id, draft: RecipeDraft };
export const Command = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("grid"), draft: RecipeDraft }),
  z.strictObject({
    kind: z.literal("reroll"),
    batchId: id,
    directives: Directives.optional(),
  }),
  z.strictObject({ kind: z.literal("vary"), ...branch }),
  z.strictObject({
    kind: z.literal("refine"),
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
export const RecipeSnapshot = z.strictObject({
  draft: RecipeDraft,
  prompts: z.array(SavedPrompt),
  text: z.string(),
  instruction: z.string().optional(),
  inputs: z
    .array(z.strictObject({ asset: Asset, hash, preparedHash: hash }))
    .max(10),
  settings: Settings,
  profileId: id,
  revision: hash,
  directives: Directives.or(z.tuple([])),
});
export type RecipeSnapshot = z.infer<typeof RecipeSnapshot>;
export const Attempt = z.strictObject({
  id,
  state: z.enum([
    "queued",
    "dispatching",
    "running",
    "succeeded",
    "interrupted",
    "failed",
  ]),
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
    status: z.enum(["active", "partial", "complete", "failed"]),
  })
  .refine(
    (b) =>
      b.slots.length === (b.kind === "refine" ? 1 : 4) &&
      b.slots.every((s, i) => s.index === i),
  );
export type Batch = z.infer<typeof Batch>;
export const StudioEvent = z.strictObject({ batchId: id, revision: positive });
export type StudioEvent = z.infer<typeof StudioEvent>;
export const Preview = z.strictObject({
  directives: RecipeSnapshot.shape.directives,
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
