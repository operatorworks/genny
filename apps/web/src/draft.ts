import {
  roles,
  referencePromptRoles,
  type PromptRole,
  type StyleSelection,
  imageIds,
  type RecipeSnapshot,
  type Asset,
  type SavedPrompt,
  type CharacterProfile,
  type RecipeDraft,
} from "@genny/contracts";
import type { Library } from "./ReferenceLibrary.js";

export function withStyle(
  draft: RecipeDraft,
  value?: StyleSelection,
): RecipeDraft {
  const { style, ...rest } = draft;
  return value
    ? { ...rest, style: { name: value.name, text: value.text } }
    : rest;
}

const supportedRoles = new Set<PromptRole>(referencePromptRoles);

export function editSnapshot({ draft, prompts }: RecipeSnapshot) {
  const supported = new Set(
    prompts
      .filter((p) => p.role !== "general" && supportedRoles.has(p.role))
      .map((p) => p.id),
  );
  const general = new Map(
    prompts.filter((p) => p.role === "general").map((p) => [p.id, p.text]),
  );
  const freeText = [
    ...draft.savedPromptIds.map((id) => general.get(id)),
    draft.freeText,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    chooseStyleAgain: prompts.some(
      (p) => p.role === "style" && draft.savedPromptIds.includes(p.id),
    ),
    draft: {
      ...draft,
      outfit: imageIds(draft, "outfit"),
      object: imageIds(draft, "object"),
      savedPromptIds: draft.savedPromptIds.filter((id) => supported.has(id)),
      freeText: freeText.length > 2048 ? "" : freeText,
      directives: undefined,
    },
    overflow: freeText.length > 2048 ? freeText : undefined,
  };
}

type Selection = { draft: RecipeDraft; conflicts: string[]; error?: string };
function applyEntry(
  draft: RecipeDraft,
  entry: Asset | SavedPrompt,
  library: Library,
): Selection {
  const conflicts: string[] = [];
  const { id, role } = entry;
  const next = { ...draft };
  if (role === "style")
    return { draft, conflicts, error: "Choose a style in Art style." };
  if (
    entry.archived ||
    role === "image" ||
    role === "output" ||
    role === "prompt-reference"
  )
    return { draft, conflicts, error: "Reference unavailable." };
  if ((draft.mapped && role !== "general") || role === "pose")
    return {
      draft,
      conflicts,
      error: "Choose portraits and a pose from the Pose editor.",
    };
  const same = (id: string) =>
    library.prompts.some((p) => p.id === id && p.role === role);
  const ids = draft.savedPromptIds;
  if (role === "general" && "text" in entry) {
    next.freeText = entry.text;
    next.savedPromptIds = ids.filter((id) => !same(id));
  } else {
    if (role === "outfit" || role === "object") {
      const images = imageIds(draft, role);
      if (images.some((i) => i !== id)) conflicts.push(role);
      next[role] = "text" in entry ? [] : [id];
    }
    if ("text" in entry || role === "outfit" || role === "object") {
      const index = ids.findIndex(same);
      if (index !== -1 && ids[index] !== id) conflicts.push(role);
      next.savedPromptIds = ids.filter((id) => !same(id));
      if ("text" in entry)
        next.savedPromptIds.splice(index === -1 ? ids.length : index, 0, id);
    } else if (role === "character" || role === "scene") {
      if (!draft[role].includes(id)) next[role] = [...draft[role], id];
    }
  }
  return { draft: next, conflicts };
}

export function selectEntry(
  draft: RecipeDraft,
  entry: Asset | SavedPrompt,
  library: Library,
): Selection {
  const selection = applyEntry(draft, entry, library);
  return selection.error
    ? selection
    : checkCapacity(draft, selection.draft, selection.conflicts);
}

function checkCapacity(
  draft: RecipeDraft,
  next: RecipeDraft,
  conflicts: string[],
): Selection {
  if (roles.flatMap((r) => imageIds(next, r)).length > 9)
    return {
      draft,
      conflicts,
      error: "Remove a reference first. Nine images maximum.",
    };
  if (next.savedPromptIds.length > 64)
    return { draft, conflicts, error: "Remove a saved prompt first." };
  return { draft: next, conflicts };
}

export function applyCharacterProfile(
  draft: RecipeDraft,
  profile: CharacterProfile,
  library: Library,
  keep = false,
): Selection {
  const members: [string, Asset | SavedPrompt | undefined][] = [];
  function image(role: string, id: string) {
    members.push([
      role,
      library.assets.find((a) => a.id === id && a.role === role && !a.archived),
    ]);
  }
  function prompt(role: string, id?: string) {
    if (id)
      members.push([
        role,
        library.prompts.find(
          (p) => p.id === id && p.role === role && !p.archived,
        ),
      ]);
  }
  image("character", profile.characterId);
  prompt("hair", profile.hairPromptId);
  prompt("body", profile.bodyPromptId);
  if (profile.outfit?.kind === "image") image("outfit", profile.outfit.assetId);
  else prompt("outfit", profile.outfit?.promptId);
  const missing = members.filter(([, a]) => !a).map(([role]) => role);
  const conflicts: string[] = [];
  if (profile.archived || missing.length)
    return {
      draft,
      conflicts,
      error:
        "Replace unavailable members: " + (missing.join(", ") || profile.name),
    };
  let next = draft;
  for (const [role, entry] of members) {
    const character =
      role === "character" &&
      draft.character.length > 0 &&
      !draft.character.includes(entry!.id);
    const result = applyEntry(
      character ? { ...next, character: [] } : next,
      entry!,
      library,
    );
    if (character || result.conflicts.length) {
      conflicts.push(role);
      if (keep) continue;
    }
    if (result.error) return { draft, conflicts, error: result.error };
    next = result.draft;
  }
  return checkCapacity(draft, next, conflicts);
}
