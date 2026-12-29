import { describe, expect, it } from "vitest";
import {
  base,
  type Asset,
  type SavedPrompt,
  type RecipeDraft,
  type RecipeSnapshot,
  type CharacterProfile,
} from "@genny/contracts";
import {
  selectEntry,
  editSnapshot,
  applyCharacterProfile,
} from "../../apps/web/src/draft.js";

function image(role: Asset["role"]): Asset {
  return {
    role,
    id: crypto.randomUUID(),
    imageUrl: "",
    width: 10,
    height: 10,
    archived: false,
    name: role,
  };
}
function prompt(role: SavedPrompt["role"], text: string): SavedPrompt {
  return { role, id: crypto.randomUUID(), archived: false, text, name: role };
}
const watercolor = prompt("style", "watercolor"),
  ink = prompt("style", "ink"),
  main = prompt("general", "A sailboat"),
  outfit = prompt("outfit", "Velvet"),
  old = prompt("general", "a".repeat(2048));
const jacket = image("outfit"),
  person = image("character"),
  prop = image("object");
const library = {
  assets: [jacket, person, prop],
  prompts: [watercolor, ink, main, outfit, old],
  presets: [],
};
const draft: RecipeDraft = {
  freeText: "A lighthouse",
  model: base,
  character: [person.id],
  scene: Array.from({ length: 7 }, () => crypto.randomUUID()),
  pose: [],
  savedPromptIds: [watercolor.id],
};
describe("draft choices", () => {
  it("replaces scoped text independently of general text and resets edits", () => {
    const first = selectEntry(draft, main, library).draft;
    expect(first.freeText).toBe(main.text);
    expect(first.savedPromptIds).toEqual([watercolor.id]);
    const swap = selectEntry(first, ink, library);
    expect(swap.conflicts).toEqual(["style"]);
    expect(swap.draft.savedPromptIds).toEqual([ink.id]);
    expect(
      selectEntry({ ...swap.draft, freeText: "edited" }, main, library).draft,
    ).toEqual(swap.draft);
  });
  it("keeps legacy text outside the draft until shortened or replaced", () => {
    const frozen = {
      draft: { ...draft, savedPromptIds: [main.id, ink.id, old.id] },
      prompts: [old, main, ink],
    } as unknown as RecipeSnapshot;
    const branch = editSnapshot(frozen);
    expect(branch.overflow).toBe(
      [main.text, old.text, draft.freeText].join("\n"),
    );
    expect(branch.draft.savedPromptIds).toEqual([ink.id]);
    expect(branch.draft.freeText).toBe("");
    expect(selectEntry(branch.draft, main, library).draft.freeText).toBe(
      main.text,
    );
    expect(frozen.draft.savedPromptIds).toHaveLength(3);
  });
  it("counts only images and applies swaps at capacity atomically", () => {
    const full = selectEntry(draft, jacket, library).draft;
    expect(selectEntry(full, prop, library).draft).toBe(full);
    const text = selectEntry(full, outfit, library);
    expect(text.conflicts).toEqual(["outfit"]);
    expect(text.draft.outfit).toEqual([]);
    expect(selectEntry(text.draft, jacket, library).draft).toEqual(full);
    const ninth = selectEntry(text.draft, prop, library).draft;
    const result = selectEntry(ninth, jacket, library);
    expect(result.error).toBeTruthy();
    expect(result.draft).toBe(ninth);
    expect(ninth.savedPromptIds).toContain(outfit.id);
  });
  it("resolves profile members together and detects stale references", () => {
    const preset: CharacterProfile = {
      id: crypto.randomUUID(),
      archived: false,
      name: "Lead",
      characterId: person.id,
      outfit: { kind: "text", promptId: outfit.id },
    };
    const full = selectEntry(draft, jacket, library).draft;
    const use = applyCharacterProfile(full, preset, library);
    expect(use.conflicts).toEqual(["outfit"]);
    expect(use.draft.savedPromptIds).toEqual([watercolor.id, outfit.id]);
    expect(applyCharacterProfile(full, preset, library, true).draft).toEqual(
      full,
    );
    const result = applyCharacterProfile(
      full,
      { ...preset, hairPromptId: ink.id, bodyPromptId: main.id },
      library,
    );
    expect(result.error).toMatch(/hair/);
    expect(result.error).toMatch(/body/);
    expect(result.draft).toBe(full);
  });
});

it("checks capacity after replacing the entire character group", () => {
  const full = {
    ...draft,
    character: [crypto.randomUUID(), crypto.randomUUID()],
  };
  const preset: CharacterProfile = {
    id: crypto.randomUUID(),
    name: "Lead",
    archived: false,
    characterId: person.id,
    outfit: { kind: "image", assetId: jacket.id },
  };
  const use = applyCharacterProfile(full, preset, library);
  expect(use.error).toBeUndefined();
  expect(use.conflicts).toEqual(["character"]);
  expect(use.draft).toMatchObject({
    character: [person.id],
    scene: full.scene,
    outfit: [jacket.id],
  });
  const keep = applyCharacterProfile(full, preset, library, true);
  expect(keep.error).toMatch(/Nine/);
  expect(keep.draft).toBe(full);
});

it("replaces one cast photo without carrying the previous signature or altering the other people", () => {
  const second = image("character");
  const cast = {
    people: ["a pianist", "a singer"],
    photoIndex: 1,
    signature: "round glasses",
  };
  const initial = { ...draft, scene: [], cast };
  const choice = selectEntry(initial, second, library);
  expect(choice.conflicts).toHaveLength(1);
  expect(choice.draft.character).toEqual([second.id]);
  expect(choice.draft.cast).toEqual({ ...cast, signature: undefined });
  expect(initial.cast.signature).toBe("round glasses");
  expect(selectEntry(initial, jacket, library).error).toBeTruthy();
  expect(selectEntry(initial, main, library).draft.cast).toEqual(cast);
});
