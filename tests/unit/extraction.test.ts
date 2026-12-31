import { execFileSync } from "node:child_process";
import { Candidates } from "@genny/contracts";
import { test, expect, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../apps/server/src/store.js";
import { saveAsset } from "../../apps/server/src/assets.js";
import { extractPose } from "../../apps/server/src/inference/pose.js";
import { portraits } from "../fixtures/scene.js";
test("offline detection preserves signed measurements and distinguishes invalid, empty and busy responses", async () => {
  const root = mkdtempSync(join(tmpdir(), "genny-extract-"));
  const store = new Store(root);
  try {
    const [photo] = await portraits();
    const asset = await saveAsset(store, photo, "Input", "pose");
    const body = { assetId: asset.id, expectedCount: 2 };
    const exe = join(root, "detector");
    const result = join(root, "offline-result");
    writeFileSync(exe, '#!/bin/sh\ncat >/dev/null\ncat "$3"\n', {
      mode: 0o700,
    });
    vi.stubEnv("GENNY_POSE_PYTHON", exe);
    vi.stubEnv("GENNY_POSE_MODEL", result);
    const person = Array.from({ length: 33 }, (_, i) => ({
      x: i === 15 ? -0.15 : 0.5,
      y: i === 23 ? 1.1 : 0.5,
      confidence: i === 15 ? 0.99 : 0.45,
      world: [0.1, -0.3, -0.4],
    }));
    writeFileSync(result, JSON.stringify(Array(4).fill(person)));
    const pending = extractPose(store, body);
    await expect(extractPose(store, body)).rejects.toMatchObject({
      status: 503,
      code: "pose_busy",
    });
    const data = await pending;
    expect(data.candidates).toHaveLength(4);
    expect(data.candidates[1].joints).toEqual(person);
    expect(new Set(data.candidates.map((c) => c.id)).size).toBe(4);
    expect(data.warnings).toHaveLength(3);
    expect(data.origin.hash).toBe(store.input(asset.id).hash);
    writeFileSync(result, "[]");
    const empty = await extractPose(store, body);
    expect(empty.candidates).toEqual([]);
    expect(empty.origin).toEqual(data.origin);
    expect(empty.warnings.join(" ")).toContain("Add a mannequin");
    for (const invalid of [
      "[[]]",
      JSON.stringify(Array(5).fill(person)),
      JSON.stringify([person]).replace("-0.15", "1e999"),
      '{"bad":',
      " ".repeat(128 * 1024) + "[]",
    ]) {
      writeFileSync(result, invalid);
      await expect(extractPose(store, body)).rejects.toMatchObject({
        status: 503,
      });
    }
    writeFileSync(
      result,
      JSON.stringify([
        [{ x: 0.2, y: 0.3, confidence: 0.9 }, ...Array(32).fill(null)],
      ]),
    );
    const head = await extractPose(store, body);
    expect(head.candidates[0].joints[0]?.world).toBeUndefined();
    expect(head.warnings.join(" ")).toContain("depth");
    store.patch("assets", asset.id, { archived: true });
    await expect(extractPose(store, body)).rejects.toMatchObject({
      status: 422,
    });
  } finally {
    vi.unstubAllEnvs();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("four all-field detections fit the subprocess byte budget", () => {
  const max = -Number.MAX_VALUE;
  const sample = {
    x: max,
    y: max,
    confidence: 0.00000000000000012345678912345678,
    world: [max, max, max],
  };
  const wire = JSON.stringify(Array(4).fill(Array(33).fill(sample)), null, 2);
  expect(Buffer.byteLength(wire)).toBeLessThan(128 * 1024);
});

test("detector pairs each signed sample with its own person's world measurement", () => {
  const raw = execFileSync(
    "/usr/bin/python3",
    [
      "-IB",
      "-c",
      `
import json, runpy
from types import SimpleNamespace as Record

extract = runpy.run_path("deploy/pose.py")["candidates"]
poses = [[Record(x=i-.3, y=.9, visibility=.4, presence=.8) for i in range(33)] for j in range(4)]
worlds = [[Record(x=i, y=j, z=-1.) for i in range(33)] for j in range(4)]
result = Record(pose_landmarks=poses, pose_world_landmarks=worlds)
print(json.dumps(extract(result), allow_nan=False))
worlds[0][1].x = None
assert "world" not in extract(result)[0][1]
result.pose_world_landmarks = []
assert "world" not in extract(result)[0][1]
for malformed in (worlds[:-1], [worlds[0][:-1], *worlds[1:]]):
    result.pose_world_landmarks = malformed
    try:
        extract(result)
    except ValueError:
        continue
    raise AssertionError("Mismatched landmark counts")
`,
    ],
    { encoding: "utf8" },
  );
  const parsed = Candidates.parse(JSON.parse(raw));
  expect(parsed).toHaveLength(4);
  parsed.forEach((joints, j) =>
    joints.forEach((p, i) =>
      expect(p).toEqual({
        x: i - 0.3,
        y: 0.9,
        confidence: 0.4,
        world: [i, j, -1],
      }),
    ),
  );
});
