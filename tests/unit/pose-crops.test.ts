import { test, expect } from "vitest";
// @ts-expect-error private offline study
import { gradeCrop } from "../pose-crops.mjs";
const points = Array.from({ length: 33 }, (_, i) => (i < 11 ? [10, 10] : null));
const target = {
  points,
  visibility: points.map((_, i) =>
    i < 10 ? "visible" : i === 10 ? "occluded" : "outside",
  ),
};
const record = {
  board: { width: 512, k: 1, targets: [target] },
  intent: "reach",
  seed: 42,
  portraits: ["a".repeat(64)],
  output: "b".repeat(64),
  unsupportedReason: "off-frame hips",
};
const person = {
  points: points.map((p, i) => (i < 9 ? p : null)),
  identityVisible: true,
  identity: record.portraits[0],
};
const sheet = {
  output: record.output,
  people: [person],
  count: 1,
  crop: true,
  edgeExits: true,
  overlap: true,
  clean: true,
  noSwaps: true,
};
test("score only visible points, require independent crop and identity checks", () => {
  expect(gradeCrop(record, sheet)).toMatchObject({
    pass: true,
    scores: [{ fraction: 0.9 }],
  });
  for (const field of [
    "crop",
    "edgeExits",
    "overlap",
    "clean",
    "noSwaps",
    "count",
  ])
    expect(gradeCrop(record, { ...sheet, [field]: false }).pass).toBe(false);
  expect(
    gradeCrop(record, { ...sheet, people: [{ ...person, identity: "wrong" }] })
      .pass,
  ).toBe(false);
  expect(
    gradeCrop(record, {
      ...sheet,
      people: [{ ...person, points: Array(33).fill(null) }],
    }).pass,
  ).toBe(false);
});
test("a silhouette requires owner grading, and prior controls must match", () => {
  const r = structuredClone(record);
  r.board.targets[0].visibility.fill("occluded");
  expect(gradeCrop(r, sheet).pass).toBe(false);
  expect(
    gradeCrop(r, {
      ...sheet,
      people: [{ ...person, ownerSilhouetteAndEdges: true }],
    }).pass,
  ).toBe(true);
  const baseline = {
    ...record,
    board: { ...record.board, renderer: "composition-v8" },
  };
  expect(gradeCrop({ ...record, baseline }, sheet).deltas[0][0]).toBe(0);
  expect(() =>
    gradeCrop({ ...record, baseline: { ...baseline, seed: 43 } }, sheet),
  ).toThrow();
});
