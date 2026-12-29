import { renderCast } from "../../apps/server/src/cast.js";
import { randomUUID } from "node:crypto";
import { Command, RecipeDraft, base } from "@genny/contracts";
import { expect, it } from "vitest";

const people = ["a man holding a lantern", "a woman with a notebook"];
const empty = {
  model: base,
  character: [],
  scene: [],
  pose: [],
  freeText: "",
  savedPromptIds: [],
};
it("validates two or three people and keeps optional identity cues attached to one available photo", () => {
  const good = { ...empty, cast: { people } };
  expect(RecipeDraft.parse(good)).toEqual(good);
  const photo = {
    ...good,
    character: [randomUUID()],
    cast: { people, photoIndex: 1, signature: "red curls" },
  };
  expect(RecipeDraft.parse(photo)).toEqual(photo);
  for (const bad of [
    { ...good, cast: photo.cast },
    { ...good, cast: { people: [...people, "a pianist"], interaction: "hug" } },
    { ...good, cast: { people, interaction: "invalid" } },
    { ...good, cast: { people, signature: "stale" } },
    { ...good, cast: { people, signature: "   " } },
    { ...good, cast: { people: ["one"] } },
    { ...good, cast: { people: [...people, ...people] } },
    { ...good, cast: { people: [...people, " "] } },
    { ...good, cast: { people: [...people, "X".repeat(513)] } },
    { ...photo, cast: { people, photoIndex: 2 } },
    { ...photo, cast: { people, photoIndex: -1 } },
    { ...photo, character: [randomUUID(), randomUUID()] },
    ...["outfit", "object", "scene", "pose"].map((key) => ({
      ...photo,
      [key]: [randomUUID()],
    })),
  ])
    expect(RecipeDraft.safeParse(bad).success).toBe(false);
});

it("keeps contact instructions and identity local to the selected pair", () => {
  const pair = {
    people: ["a pianist in blue", "a singer in green"],
    interaction: "hug" as const,
  };
  const text = renderCast("A reunion.", pair);
  expect(text).toContain("embrace");
  expect(text).toContain("both faces");
  const hands = renderCast("", { ...pair, interaction: "hands" }, undefined, [
    { role: "body", text: "tall" },
  ]);
  expect(hands).toContain("clasped hands");
  expect(hands).toContain("a pianist in blue (Body: tall)");
  expect(hands).not.toContain("image 1");
  expect(text).not.toMatch(/image [12]|visually separated/);
  const withParent = renderCast(
    "A reunion.",
    { ...pair, photoIndex: 1, signature: "round glasses" },
    2,
    [{ role: "hair", text: "Red\ncurls" }],
  );
  expect(withParent).toContain("image 2");
  expect(withParent).not.toContain("image 1");
  expect(withParent).toContain("Hair: Red curls");
  expect(withParent).not.toContain("exact face, hair");
  expect(renderCast("", pair, 1)).toContain("exact face, hair");
  expect(withParent).toContain("round glasses");
  expect(withParent).toContain(
    "person on the left has a completely distinct face",
  );
});

it("rejects punctuation-only new person descriptions without invalidating old drafts", () => {
  const draft = {
    ...empty,
    cast: { people: ["...", "a singer"], interaction: "hug" },
  };
  expect(RecipeDraft.safeParse(draft).success).toBe(true);
  for (const kind of ["grid", "vary", "refine"]) {
    const meta =
      kind === "grid"
        ? {}
        : {
            parentOutputId: randomUUID(),
            ...(kind === "refine" ? { instruction: "daylight" } : {}),
          };
    expect(Command.safeParse({ kind, ...meta, draft }).success).toBe(false);
    expect(
      Command.safeParse({
        kind,
        ...meta,
        draft: {
          ...draft,
          cast: { ...draft.cast, people: ["歌手", "a pianist"] },
        },
      }).success,
    ).toBe(true);
  }
});
