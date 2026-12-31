import { test, expect } from "vitest";
import {
  Command,
  base,
  imageIds,
  RecipeDraft,
  SavedPrompt,
  CreateCharacterProfile,
  StudioEvent,
  JobSummary,
  JobDetail,
} from "@genny/contracts";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
test("rejects malformed commands and unknown fields", () => {
  for (const input of [
    { kind: "unknown" },
    { kind: "reroll", batchId: crypto.randomUUID(), path: "foo" },
    { kind: "refine", instruction: " " },
  ])
    expect(Command.safeParse(input).success).toBe(false);
});
test("Switchboard archive matches recorded hashes and lockfile", () => {
  const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const { sha, sha256, integrity } = read(
    "vendor/switchboard/switchboard.json",
  );
  const data = readFileSync("vendor/switchboard/switchboard-" + sha + ".tgz");
  expect(createHash("sha256").update(data).digest("hex")).toBe(sha256);
  expect("sha512-" + createHash("sha512").update(data).digest("base64")).toBe(
    integrity,
  );
  expect(
    read("package-lock.json").packages[
      "node_modules/@operatorworks/switchboard"
    ].integrity,
  ).toBe(integrity);
});

test("legacy drafts parse without changing history and new selections are strict", () => {
  const id = crypto.randomUUID();
  const draft = {
    model: base,
    character: [],

    scene: [],
    savedPromptIds: [id],
    freeText: "",
  };
  expect(imageIds(RecipeDraft.parse(draft), "object")).toEqual([]);
  expect(RecipeDraft.parse(draft)).toEqual(draft);
  for (const role of ["object", "outfit"]) {
    expect(RecipeDraft.safeParse({ ...draft, [role]: [id, id] }).success).toBe(
      false,
    );
  }
  const valid = { name: "a".repeat(120), text: "🌊".repeat(1024) };
  expect(RecipeDraft.parse({ ...draft, style: valid }).style).toEqual(valid);
  for (const style of [
    null,
    { ...valid, name: " " },
    { ...valid, text: " " },
    { ...valid, name: valid.name + "x" },
    { ...valid, text: valid.text + "x" },
    { ...valid, id },
  ])
    expect(RecipeDraft.safeParse({ ...draft, style }).success).toBe(false);
  const old = { id, name: "legacy", text: "Rain", archived: false };
  expect(SavedPrompt.parse(old).role).toBe("general");
  const scoped = { ...old, role: "style", sourceAssetId: crypto.randomUUID() };
  expect(SavedPrompt.parse(scoped)).toEqual(scoped);
  expect(SavedPrompt.safeParse({ ...old, role: "character" }).success).toBe(
    false,
  );
  const profile = { name: "Traveler", characterId: id };
  for (const outfit of [
    { kind: "image", assetId: id, promptId: id },
    { kind: "image", promptId: id },
    { kind: "text", assetId: id },
  ])
    expect(
      CreateCharacterProfile.safeParse({ ...profile, outfit }).success,
    ).toBe(false);
  expect(
    CreateCharacterProfile.safeParse({ ...profile, settings: {} }).success,
  ).toBe(false);
});

test("task events and listings exclude results and execution options", () => {
  const id = crypto.randomUUID();
  expect(StudioEvent.parse({ taskId: id, revision: 1 })).toEqual({
    taskId: id,
    revision: 1,
  });
  expect(
    StudioEvent.safeParse({ taskId: id, batchId: id, revision: 1 }).success,
  ).toBe(false);
  const description = {
    kind: "describe",
    id,
    assetId: id,
    target: "palette",
    review: "pending",
    retryable: false,
    state: "succeeded",
    cancelRequested: false,
    createdAt: new Date().toISOString(),
    origin: "prompt-reference",
    dispatchSeq: 1,
  };
  expect(JobSummary.parse(description)).toEqual(description);
  const detail = { ...description, revision: 1, generatedText: "blue" };
  expect(JobDetail.parse(detail)).toEqual(detail);
  expect(JobSummary.safeParse(detail).success).toBe(false);
  expect(JobDetail.safeParse({ ...detail, path: "private" }).success).toBe(
    false,
  );
});
import { DraftScene } from "@genny/contracts";
import { solid } from "../fixtures/solid.js";
import { scene } from "../fixtures/scene.js";
test("object identities, names, dimensions and scene budget", () => {
  const s = scene(512, 512, 1),
    o = solid(),
    p = o.parts[0];
  const valid = (objects: unknown[]) =>
    DraftScene.safeParse({ ...s, objects }).success;
  expect(valid([o])).toBe(true);
  for (const item of [
    { id: p.id },
    { id: s.figures[0].id },
    { label: "other" },
    { parts: [] },
    ...[" ", "x\ny", "a".repeat(61), "\tx"].map((label) => ({
      label,
      parts: [{ ...p, name: label }],
    })),
    ...[
      { orientation: [0, 0, 0, 2] },
      { size: [1, Infinity, 1] },
      { size: [0, 1, 1] },
      { id: "invalid" },
    ].map((change) => ({ parts: [{ ...p, ...change }] })),
  ])
    expect(valid([{ ...o, ...item }])).toBe(false);
  expect(
    valid([
      { ...o, parts: Array.from({ length: 12 }, () => solid().parts[0]) },
      solid(),
    ]),
  ).toBe(false);
});
