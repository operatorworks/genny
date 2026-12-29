import {
  roles,
  type Asset,
  type Batch,
  type Command,
  type RecipeDraft,
  type SavedPrompt,
} from "@genny/contracts";
import { Problem } from "./common.js";
import type { Store } from "./store.js";

type Recipe = {
  draft: RecipeDraft;
  prompts: SavedPrompt[];
  text: string;
  instruction?: string;
  inputs: { asset: Asset; hash: string; preparedHash?: string }[];
  sourceBatchId?: string;
  parentOutputId?: string;
  exclude?: string[];
  requiredRevision?: string;
};

const instructions = {
  character: "Preserve the character identity from",
  pose: "Match the posture from",
  scene: "Use the setting from",
  output: "Start with and preserve unchanged details from",
};

function requireActive(item: Asset | SavedPrompt) {
  if (item.archived)
    throw new Problem(
      409,
      "archived",
      "Restore or remove the archived selection.",
    );
}

export function resolveRecipe(store: Store, command: Command): Recipe {
  if (command.kind === "reroll") {
    const source = store.batch(command.batchId);
    const { prompts, text, instruction, inputs, directives, revision, draft } =
      source.snapshot;
    return {
      sourceBatchId: source.id,
      parentOutputId: source.parentOutputId,
      requiredRevision: revision,
      exclude: directives,
      draft: { ...draft, directives: undefined },
      prompts,
      text,
      instruction,
      inputs,
    };
  }

  const draft = { ...command.draft };
  const mixed = draft.character.length > 0 && draft.pose.length > 0;
  if (mixed) draft.poseMode ??= "guide";
  else delete draft.poseMode;
  if (roles.reduce((total, role) => total + draft[role].length, 0) > 9) {
    throw new Problem(422, "capacity", "Select up to nine library references.");
  }
  const inputs: Recipe["inputs"] = [];
  const parentOutputId =
    command.kind === "grid" ? undefined : command.parentOutputId;
  let source: Batch | undefined;
  if (parentOutputId) {
    const parent = store.input(parentOutputId);
    const owner = store.db
      .prepare(
        "SELECT batch FROM slots JOIN attempts USING(batch,idx) WHERE output_asset=? AND state='succeeded'",
      )
      .get(parentOutputId);
    if (!owner || parent.asset.role !== "output") {
      throw new Problem(
        422,
        "parent",
        "Choose a completed result as the parent.",
      );
    }
    source = store.batch(String(owner.batch));
    inputs.push(parent);
  }

  // Archived references remain usable in descendants that inherited them.
  for (const role of roles) {
    for (const id of draft[role]) {
      const input = store.input(id);
      if (input.asset.role !== role)
        throw new Problem(
          422,
          "role",
          "Choose a reference matching the selected role.",
        );
      if (!source?.snapshot.draft[role].includes(id))
        requireActive(input.asset);
      inputs.push(input);
    }
  }
  const prompts = draft.savedPromptIds.map((id) => {
    const prompt = store.saved(id);
    if (!source?.snapshot.draft.savedPromptIds.includes(id))
      requireActive(prompt);
    return prompt;
  });
  const lines = [...prompts.map((p) => p.text), draft.freeText.trim()].filter(
    Boolean,
  );
  if (!lines.length) {
    if (!inputs.length)
      throw new Problem(422, "empty", "Add a prompt or a reference.");
    lines.push("Compose one coherent image using the numbered references.");
  }
  inputs.forEach(({ asset }, i) => {
    if (asset.role === "prompt-reference")
      throw new Problem(
        422,
        "role",
        "Convert the reference to a prompt first.",
      );
    const source = `${instructions[asset.role]} image ${i + 1}`;
    if (mixed && asset.role === "character") {
      lines.push(
        source + ". Use this character’s face, hair and distinctive features.",
      );
    } else if (mixed && asset.role === "pose") {
      lines.push(
        source +
          " only. " +
          (draft.poseMode === "guide"
            ? "Translate the diagram into a natural body. Omit outlines and joint markers."
            : "Ignore this person's appearance, clothes and surroundings."),
      );
    } else lines.push(source + ".");
  });
  if (mixed)
    lines.push(
      "Use only the character references for identity, even when the description or pose conflicts.",
    );
  const instruction =
    command.kind === "refine" ? command.instruction : undefined;
  if (instruction) lines.push("Make this change: " + instruction);
  return {
    draft,
    prompts,
    text: lines.join("\n"),
    instruction,
    inputs,
    sourceBatchId: source?.id,
    parentOutputId,
  };
}
