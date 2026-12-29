import sharp from "sharp";
import { z } from "zod";
import {
  id,
  gripMasksOverlap,
  gripRadius,
  gripFeather,
} from "@genny/contracts";
import type { Store } from "./store.js";
import { Problem } from "./common.js";
import { planGripEdits } from "./inference/grips.js";
import { blendDetails } from "./inference/blend.js";

export async function handPlans(
  store: Store,
  batchId: string,
  mirror: boolean,
) {
  const batch = store.batch(batchId),
    parent = batch.slots[0].outputId;
  if (!batch.snapshot.draft.mapped || !parent)
    throw new Problem(422, "pose", "Select a finished pose.");
  return (
    await planGripEdits(
      batch.snapshot,
      parent,
      store.image(parent),
      (hash) => store.read(hash),
      { mirrorGrips: mirror },
    )
  ).map((plan) => plan.command);
}
export async function handImage(store: Store, batchId: string, query: unknown) {
  const { parts } = z
    .strictObject({
      parts: z
        .string()
        .transform((value) => value.split(","))
        .pipe(z.array(id).min(1).max(3)),
    })
    .parse(query);
  const batch = store.batch(batchId),
    parent = batch.slots[0].outputId;
  if (!parent || !batch.snapshot.draft.mapped)
    throw new Problem(422, "pose", "Choose a finished pose.");
  const patches: Parameters<typeof blendDetails>[1] = [];
  for (const part of parts) {
    const child = store.batch(part),
      region = child.snapshot.region,
      output = child.slots[0].outputId;
    if (
      !region ||
      !output ||
      child.parentOutputId !== parent ||
      patches.some((p) => gripMasksOverlap(p, region))
    )
      throw new Problem(
        422,
        "grip",
        "Choose separate finished hand edits for this pose.",
      );
    const bytes = store.image(output);
    patches.push({
      ...region,
      radius: gripRadius,
      feather: gripFeather,
      bytes: region.mirror ? await sharp(bytes).flop().png().toBuffer() : bytes,
    });
  }
  return blendDetails(store.image(parent), patches);
}
