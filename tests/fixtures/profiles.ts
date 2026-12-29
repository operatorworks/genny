import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { base, turbo } from "@genny/contracts";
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

export function makeVisionConfig(root: string) {
  const config = makeConfig(root);
  const bin = join(root, "comfy-env/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "python"),
    readFileSync(join(import.meta.dirname, "vision-backend")),
    { mode: 0o700 },
  );
  const visionRoot = join(root, "vision");
  mkdirSync(visionRoot, { recursive: true });
  const files = [
    "config.json",
    "tokenizer.json",
    "chat_template.jinja",
    "preprocessor_config.json",
    "model.safetensors.index.json",
    "model-00001-of-00002.safetensors",
    "model-00002-of-00002.safetensors",
  ].map((path) => {
    const file = join(visionRoot, path);
    writeFileSync(file, "frozen");
    return { path, size: 6, sha256: sha(file) };
  });
  const manifest = join(visionRoot, "manifest.json");
  writeFileSync(manifest, JSON.stringify(files));
  writeFileSync(
    config,
    JSON.stringify({
      ...JSON.parse(readFileSync(config, "utf8")),
      visionRoot,
      visionManifestHash: sha(manifest),
    }),
  );
  return config;
}

export class EditProfiles extends Profiles {
  override async list() {
    const { env, executable, source, assertCurrent, ...safe } =
      await this.select(turbo, 1);
    return [safe];
  }
  override async select(model: string, count: number, force = false) {
    if (model !== turbo || count !== 1)
      throw Error("Expected exactly one Heretic edit");
    const p = await super.select(base, 1, force);
    return {
      ...p,
      model: turbo as typeof turbo,
      settings: { ...p.settings, steps: 8 },
      source: { width: 512, height: 512 },
      env: { ...p.env, OP_TURBO_MODEL_ROOT: p.env.OP_MODEL_ROOT } as Record<
        string,
        string
      >,
    };
  }
}
