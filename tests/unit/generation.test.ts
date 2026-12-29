import { expect, test } from "vitest";
import { base, type Batch, type QualifiedProfile } from "@genny/contracts";
import { generation, type Editing } from "../../apps/web/src/useGeneration.js";
const draft = {
  freeText: "Harbor",
  character: [],
  pose: [],
  scene: [],
  savedPromptIds: [],
  model: base,
} as const;
const edit: Editing = {
  draft: { ...draft, character: [], pose: [], scene: [], savedPromptIds: [] },
  kind: "grid",
  instruction: "",
};
const profiles = [0, 1, 2].map(
  (count) => ({ model: base, count, available: true }) as QualifiedProfile,
);
const items = [{ id: "source", slots: [{ outputId: "parent" }] }] as Batch[];
const prepare = (value: Editing) => generation(value, profiles, items);
test("qualifies exact counts including a finished parent", () => {
  expect(prepare(edit).profile?.count).toBe(0);
  const branch = {
    ...edit,
    kind: "refine" as const,
    parent: "parent",
    instruction: "sunset",
  };
  expect(prepare(branch).profile?.count).toBe(1);
  expect(
    prepare({ ...branch, draft: { ...edit.draft, pose: ["pose"] } }).profile
      ?.count,
  ).toBe(2);
  expect(prepare({ ...branch, parent: "upload" }).command).toBeUndefined();
  expect(prepare({ ...branch, instruction: "" }).command).toBeUndefined();
});
test("invalid people and missing source block submission, reroll sends no mutable draft", () => {
  expect(
    prepare({ ...edit, draft: { ...edit.draft, cast: { people: ["", ""] } } })
      .command,
  ).toBeUndefined();
  expect(
    prepare({ ...edit, kind: "reroll", source: "missing" }).command,
  ).toBeUndefined();
  expect(
    prepare({ ...edit, kind: "reroll", source: "source" }).command,
  ).toEqual({
    kind: "reroll",
    batchId: "source",
  });
});
