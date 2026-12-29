import { test, expect, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../apps/server/src/store.js";
import { saveAsset } from "../../apps/server/src/assets.js";
import { extractPose } from "../../apps/server/src/inference/pose.js";
import { portraits } from "../fixtures/scene.js";
test("offline detection preserves all candidates and distinguishes invalid, empty and busy responses", async () => {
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
    const person = Array.from({ length: 33 }, () => ({
      x: 0.5,
      y: 0.5,
      confidence: 0.65,
      visible: true,
      edited: false,
    }));
    writeFileSync(result, JSON.stringify(Array(4).fill(person)));
    const pending = extractPose(store, body);
    await expect(extractPose(store, body)).rejects.toMatchObject({
      status: 503,
      code: "pose_busy",
    });
    const data = await pending;
    expect(data.candidates).toHaveLength(4);
    expect(new Set(data.candidates.map((c) => c.id)).size).toBe(4);
    expect(data.warnings).toHaveLength(3);
    expect(data.origin.hash).toBe(store.input(asset.id).hash);
    writeFileSync(result, "[]");
    await expect(extractPose(store, body)).rejects.toMatchObject({
      status: 422,
    });
    writeFileSync(result, "[[]]");
    await expect(extractPose(store, body)).rejects.toMatchObject({
      status: 503,
    });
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
