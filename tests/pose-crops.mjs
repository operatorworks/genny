// Offline scoring for the disposable crop study. Annotations are made on
// outputs without overlaying the target or fitting the observed coordinates.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Board, Command, hash } from "@genny/contracts";
import { projectScene } from "@genny/pose3d";
import { privateFixture, read, write } from "./benchmark/protocol.mjs";
export const cases = [
  "face",
  "waist",
  "side",
  "reach",
  "cross",
  "seated",
  "trio",
];
const sha = (data) => createHash("sha256").update(data).digest("hex");
export function gradeCrop(record, observed) {
  const { board, seed, portraits, intent, baseline } = record;
  const side = board.width / board.k;
  assert(Number.isSafeInteger(seed) && intent.trim());
  assert.equal(observed.output, hash.parse(record.output));
  assert.equal(observed.people.length, board.targets.length);
  assert.equal(portraits.length, board.targets.length);
  portraits.forEach((p) => hash.parse(p));
  const scores = board.targets.map(({ points, visibility }, i) => {
    const person = observed.people[i];
    assert.equal(person.points.length, 33);
    const visible = points.flatMap((p, j) =>
      visibility[j] === "visible" ? [j] : [],
    );
    const hits = visible.filter((j) => {
      const q = person.points[j],
        p = points[j];
      return (
        Array.isArray(q) &&
        q.length === 2 &&
        q.every((n) => Number.isFinite(n) && n >= 0 && n < side) &&
        Math.hypot(q[0] - p[0], q[1] - p[1]) <= 0.05 * Math.hypot(side, side)
      );
    }).length;
    const fraction = visible.length ? hits / visible.length : null;
    const identity =
      person.identityVisible === false
        ? person.identity === null
        : person.identityVisible === true && person.identity === portraits[i];
    return {
      identity,
      hits,
      visible: visible.length,
      fraction,
      pass:
        identity &&
        (fraction === null
          ? person.ownerSilhouetteAndEdges === true
          : fraction >= 0.9),
    };
  });
  let deltas = null;
  if (baseline) {
    assert.equal(baseline.board.renderer, "composition-v8");
    assert.equal(baseline.intent, intent);
    assert.equal(baseline.seed, seed);
    assert.deepEqual(baseline.portraits, portraits);
    assert.equal(baseline.board.targets.length, board.targets.length);
    hash.parse(baseline.output);
    deltas = baseline.board.targets.map(({ points }, i) =>
      points.map((p, j) => {
        const q = board.targets[i].points[j];
        return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1]) : null;
      }),
    );
  } else assert(record.unsupportedReason?.trim());
  return {
    scores,
    deltas,
    unsupportedReason: baseline ? undefined : record.unsupportedReason,
    pass:
      scores.every((s) => s.pass) &&
      observed.count === scores.length &&
      ["crop", "edgeExits", "overlap", "clean", "noSwaps"].every(
        (k) => observed[k] === true,
      ),
  };
}
export function scoreStudy(file) {
  privateFixture(file);
  const records = read(file);
  assert.deepEqual(
    records.map((r) => r.name),
    cases,
  );
  const report = records.map((record) => {
    const { name, output, board, command } = record;
    const load = (suffix) => {
      const p = join(dirname(file), name + suffix);
      privateFixture(p);
      return readFileSync(p);
    };
    assert.equal(sha(load(".output.png")), output);
    assert.equal(sha(load(".prepared.png")), board.preparedHash);
    Board.parse(board);
    const { draft } = Command.parse(command);
    assert.equal(draft.freeText, record.intent);
    const projected = projectScene(draft.mapped.scene, board.width / board.k);
    assert.equal(projected.length, board.targets.length);
    projected.forEach(({ figureId, points }, i) => {
      assert.equal(figureId, board.targets[i].figureId);
      assert.deepEqual(
        points.map((p) => (p.hidden || p.outside ? null : [p.x, p.y])),
        board.targets[i].points,
      );
    });
    const grade = gradeCrop(record, JSON.parse(load(".observed")));
    return {
      name,
      attemptedFit: record.attemptedFit,
      correctedFit: record.correctedFit,
      ...grade,
    };
  });
  write(file + ".scores", report);
  assert(
    report.every((r) => r.pass),
    "Crop study failed. Hold rollout.",
  );
  return report;
}
if (import.meta.main) {
  process.umask(0o077);
  scoreStudy(process.argv[2]);
}
