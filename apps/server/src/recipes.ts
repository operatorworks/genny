import {
  turbo,
  roles,
  roleName,
  promptRoles,
  imageIds,
  type Asset,
  type Batch,
  type Mapped,
  type Command,
  type RecipeDraft,
  type Board,
  type RecipeSnapshot,
  type SavedPrompt,
} from "@genny/contracts";
import { Problem } from "./common.js";
import type { Store } from "./store.js";

type RecipeInfo = {
  prompts: SavedPrompt[];
  text: string;
  instruction?: string;
  sourceBatchId?: string;
  parentOutputId?: string;
  exclude?: string[];
  requiredRevision?: string;
};

export type OrdinaryRecipe = RecipeInfo & {
  kind: "ordinary";
  draft: RecipeDraft & { mapped?: never };
  inputs: {
    asset: Exclude<Asset, { role: "image" }>;
    hash: string;
    preparedHash?: string;
  }[];
};

export type BoardRecipe = RecipeInfo & {
  draft: RecipeDraft & { mapped: Mapped };
  characters: NonNullable<RecipeSnapshot["characters"]>;
  inputs: [];
} & (
    | { kind: "mapped"; sourceBatchId?: never }
    | {
        kind: "repeat";
        sourceBatchId: string;
        requiredRevision: string;
        frozen: Board;
      }
  );

type Recipe = OrdinaryRecipe | BoardRecipe;

const instructions = {
  character: "Preserve the character identity from",
  scene: "Use the setting from",
  outfit: "Borrow only the garment from",
  object: "Borrow only the object from",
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
    if (source.snapshot.region)
      throw new Problem(
        422,
        "detail",
        "Refine the original group image again.",
      );
    const { prompts, text, instruction, inputs, directives, revision, draft } =
      source.snapshot;
    const saved = {
      sourceBatchId: source.id,
      parentOutputId: source.parentOutputId,
      requiredRevision: revision,
      exclude: directives,
      prompts,
      text,
      instruction,
    };
    if (draft.mapped) {
      if (command.directives)
        throw new Problem(422, "directives", "Repeat without directives.");
      const frozen = inputs[0],
        characters = source.snapshot.characters;
      if (frozen?.kind !== "board" || !characters)
        throw new Problem(409, "source", "Review the saved pose again.");
      return {
        ...saved,
        kind: "repeat",
        draft: { ...draft, mapped: draft.mapped, directives: undefined },
        characters,
        frozen,
        inputs: [],
      };
    }
    return {
      ...saved,
      kind: "ordinary",
      draft: { ...draft, mapped: undefined, directives: undefined },
      inputs: inputs.filter((i) => i.kind === "asset"),
    };
  }

  const draft = {
    ...command.draft,
    outfit: imageIds(command.draft, "outfit"),
    object: imageIds(command.draft, "object"),
  };
  if (draft.mapped) {
    const { scene, bindings } = draft.mapped;
    const figures = [...scene.figures].sort((a, b) =>
      a.label.localeCompare(b.label),
    );
    const ordered = figures.map((f) =>
      bindings.find((b) => b.figureId === f.id)!,
    );
    const mapped = { scene: { ...scene, figures }, bindings: ordered };
    const origin = scene.origin;
    if (origin.kind === "photo") {
      const { asset, hash } = store.input(origin.assetId);
      requireActive(asset);
      if (
        asset.role !== "pose" ||
        hash !== origin.hash ||
        asset.width !== scene.width ||
        asset.height !== scene.height
      )
        throw new Problem(409, "source", "Review the original pose again.");
    }
    const characters = ordered.map((b) => {
      const input = store.input(b.characterAssetId);
      requireActive(input.asset);
      if (
        input.asset.role !== "character" ||
        (origin.kind === "photo" && origin.hash === input.hash)
      )
        throw new Problem(422, "role", "Select character photos.");
      return { ...input, asset: input.asset };
    });
    if (new Set(characters.map((c) => c.hash)).size !== characters.length)
      throw new Problem(422, "duplicate", "Select distinct portraits.");
    return {
      kind: "mapped",
      draft: { ...draft, mapped },
      characters,
      inputs: [],
      prompts: [],
      text: "",
    };
  }
  const mixed =
    draft.character.length > 0 &&
    roles.some(
      (role) => role !== "character" && imageIds(draft, role).length > 0,
    );
  if (
    roles.reduce((total, role) => total + imageIds(draft, role).length, 0) > 9
  ) {
    throw new Problem(422, "capacity", "Select up to nine library references.");
  }
  const inputs: OrdinaryRecipe["inputs"] = [];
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
    inputs.push({ ...parent, asset: parent.asset });
  }

  if (command.kind === "refine" && command.region) {
    if (
      !source?.snapshot.draft.mapped ||
      draft.model !== turbo ||
      roles.some((role) => imageIds(draft, role).length) ||
      inputs[0].asset.width !== 512 ||
      inputs[0].asset.height !== 512
    )
      throw new Problem(
        422,
        "detail",
        "Choose only a 512-pixel mapped parent for a grip refinement.",
      );
  }
  // Archived references remain usable in descendants that inherited them.
  for (const role of roles) {
    for (const id of imageIds(draft, role)) {
      const input = store.input(id);
      if (input.asset.role !== role)
        throw new Problem(
          422,
          "role",
          "Choose a reference matching the selected role.",
        );
      if (!source || !imageIds(source.snapshot.draft, role).includes(id))
        requireActive(input.asset);
      inputs.push({ ...input, asset: input.asset });
    }
  }
  const prompts = draft.savedPromptIds.map((id) => {
    const prompt = store.saved(id);
    if (prompt.role === "style")
      throw new Problem(
        422,
        "style_reference",
        "Choose a style in Art style instead.",
      );
    if (!source?.snapshot.draft.savedPromptIds.includes(id))
      requireActive(prompt);
    return prompt;
  });
  const selected = new Set<SavedPrompt["role"]>();
  for (const { role } of prompts) {
    if (role === "general")
      throw new Problem(
        422,
        "general",
        "Copy the general prompt into the main text.",
      );
    if (
      selected.has(role) ||
      ((role === "outfit" || role === "object") && imageIds(draft, role).length)
    )
      throw new Problem(
        422,
        "duplicate_role",
        "Choose only one reference for " + role + ".",
      );
    selected.add(role);
  }
  const lines = draft.freeText.trim() ? [draft.freeText] : [];
  for (const role of promptRoles) {
    const prompt =
      role === "style" ? draft.style : prompts.find((p) => p.role === role);
    if (!prompt) continue;
    lines.push(roleName(role) + ": " + prompt.text);
  }
  if (!lines.length) {
    if (!inputs.length)
      throw new Problem(422, "empty", "Add a prompt or a reference.");
    if (command.kind !== "refine")
      lines.push("Compose one coherent image using the numbered references.");
  }
  inputs.forEach(({ asset }, i) => {
    if (asset.role === "pose" || asset.role === "prompt-reference")
      throw new Problem(
        422,
        "role",
        "Convert the reference to a prompt first.",
      );
    const source = `${instructions[asset.role]} image ${i + 1}`;
    if (mixed && asset.role === "character") {
      lines.push(
        source +
          (selected.has("hair")
            ? ". Preserve facial identity."
            : ". Preserve facial identity and hair."),
      );
    } else if (asset.role === "outfit" || asset.role === "object") {
      lines.push(source + ". Ignore people and surroundings.");
    } else lines.push(source + ".");
  });
  if (mixed)
    lines.push(
      "Use only the character references for identity, even when other references or descriptions conflict.",
    );
  const instruction =
    command.kind === "refine" ? command.instruction : undefined;
  if (instruction)
    lines.push(
      "Prioritize this change and preserve unrelated traits: " + instruction,
    );
  return {
    kind: "ordinary",
    draft: { ...draft, mapped: undefined },
    prompts,
    text: lines.join("\n"),
    instruction,
    inputs,
    sourceBatchId: source?.id,
    parentOutputId,
  };
}
