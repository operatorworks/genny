import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { base } from "@genny/contracts";
const sha = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
export function makeConfig(root: string) {
  const executable = join(import.meta.dirname, "image-backend");
  const profiles = Array.from({ length: 11 }, (_, count) => {
    const state = join(root, String(count || 1)),
      evidence = join(state, "evidence");
    mkdirSync(evidence, { recursive: true });
    mkdirSync(join(state, "qualified-images"), { recursive: true });
    const file = join(state, "qualified-images", base + ".json");
    writeFileSync(
      file,
      JSON.stringify({
        size: 512,
        steps: 25,
        seed: 42,
        editInputs: count || 1,
        generate: count <= 1,
      }),
    );
    return {
      id: randomUUID(),
      model: base,
      count,
      state,
      evidence,
      evidenceHash: sha(file),
      size: 512,
    };
  });
  const config = join(root, "profiles.json");
  writeFileSync(join(root, "gpu.lock"), "");
  writeFileSync(
    config,
    JSON.stringify({
      executable,
      executableHash: sha(executable),
      modelRoot: root,
      gpuLock: join(root, "gpu.lock"),
      pause: join(root, "paused"),
      runtime: root,
      requiredMemoryBytes: 1,
      profiles,
    }),
  );
  return config;
}
