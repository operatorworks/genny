import { verifyCheckpoint } from "./checkpoint.js";
import { execFile } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  base,
  turbo,
  hash,
  id,
  Model,
  QualifiedProfile,
  Settings,
} from "@genny/contracts";
import { Problem, digest } from "../common.js";

const execute = promisify(execFile);
const sparkPin = "94532f543eac3dfb26c422f33212a6f48c6bd6d9";
const path = z.string().refine(isAbsolute);
const positive = z.int().positive();
const dimensions = z
  .strictObject({ width: positive, height: positive })
  .refine((d) => d.width * d.height <= 25_000_000);
const entry = z.strictObject({
  id,
  model: Model,
  count: z.int().min(0).max(10),
  state: path,
  evidence: path,
  evidenceHash: hash,
  size: z.union([z.literal(512), z.literal(1024)]),
  source: dimensions.optional(),
  windowEnds: z.iso.datetime().optional(),
});
const config = z
  .strictObject({
    executable: path,
    executableHash: hash,
    modelRoot: path,
    gpuLock: path,
    pause: path,
    runtime: path,
    requiredMemoryBytes: positive,
    turboModelRoot: path.optional(),
    visionRoot: path.optional(),
    visionManifestHash: hash.optional(),
    profiles: z.array(entry).max(13),
  })
  .refine(({ profiles }) => {
    const edits = profiles.filter((p) => p.model === base && p.count);
    const generate = profiles.find((p) => p.model === base && !p.count);
    return (
      new Set(profiles.map((p) => p.id)).size === profiles.length &&
      new Set(profiles.map((p) => p.model + p.count)).size ===
        profiles.length &&
      new Set(edits.map((p) => p.state)).size === edits.length &&
      new Set(edits.map((p) => p.evidence)).size === edits.length &&
      (!generate ||
        !edits.length ||
        edits.some(
          (p) =>
            p.count === 1 &&
            p.state === generate.state &&
            p.evidence === generate.evidence,
        ))
    );
  });
type Entry = z.infer<typeof entry>;
type Config = z.infer<typeof config>;

const range = z.strictObject({ min: z.int(), max: z.int() });
const descriptor = z.strictObject({
  defaults: Settings,
  dimensions: z.tuple([dimensions]),
  steps: range,
  seed: range,
  inputs: range
    .extend({ types: z.tuple([z.literal("image/png")]), maxBytes: positive })
    .optional(),
  maxPromptBytes: positive.max(2048),
});
const inventory = z.strictObject({
  version: z.literal(1),
  complete: z.literal(true),
  models: z
    .array(
      z.object({
        id: z.string(),
        state: z.enum(["ready", "unavailable"]),
        actions: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(100),
});
export type Profile = QualifiedProfile & {
  settings: z.infer<typeof Settings>;
  executable: string;
  env: Record<string, string>;
  source?: z.infer<typeof dimensions>;
  assertCurrent: () => void;
};

function bytes(file: string) {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 4 << 20) throw Error();
  return readFileSync(file);
}

function checkEvidence(p: Entry, action: "edit" | "generate") {
  const dir = join(p.state, "qualified-images");
  if (p.model === base) {
    if (p.source || digest(bytes(join(dir, base + ".json"))) !== p.evidenceHash)
      throw Error();
    return;
  }
  const acceptance = JSON.parse(
    bytes(join(dir, turbo + "-" + action + ".json")).toString(),
  );
  const report = bytes(
    join(p.evidence, id.parse(acceptance.evidence), "cold.json"),
  );
  if (
    acceptance.accepted !== true ||
    acceptance.report !== p.evidenceHash ||
    digest(report) !== p.evidenceHash
  )
    throw Error();
  return checkProjection(
    JSON.parse(report.toString()),
    p.source,
    action,
    p.size,
  );
}

// Spark's describe omits source dimensions. Only the accepted cold report
// establishes the exact conditioning format for the installed Turbo action.
export function checkProjection(
  report: unknown,
  source: Profile["source"],
  action: "edit" | "generate",
  size: number,
) {
  const { control } = z
    .object({
      control: z.object({
        model: z.literal(turbo),
        operation: z.literal(action),
        size: z.literal(size),
        frames: z
          .array(
            z.object({
              length: positive.max(8 << 20),
              dimensions: z.tuple([positive, positive]),
            }),
          )
          .length(action === "edit" ? 1 : 0),
      }),
    })
    .parse(report);
  const frame = control.frames[0];
  if (
    frame
      ? !source ||
        frame.dimensions[0] !== source.width ||
        frame.dimensions[1] !== source.height
      : source
  )
    throw Error();
  return frame?.length;
}

async function discover(
  c: Config,
  p: Entry,
  configFile: string,
  configDigest: string,
): Promise<Profile> {
  const action = p.count ? "edit" : "generate";
  if (digest(bytes(c.executable)) !== c.executableHash) throw Error();
  const env: Record<string, string> = {
    PATH: "/usr/bin:/bin",
    OP_MODEL_ROOT: c.modelRoot,
    OP_SPARK_STATE: p.state,
    OP_SPARK_EVIDENCE: p.evidence,
    OP_SPARK_RUNTIME: c.runtime,
    OP_SPARK_GPU_LOCK: c.gpuLock,
    OP_SPARK_REQUIRED_MEMORY_BYTES: String(c.requiredMemoryBytes),
  };
  const options = {
    env,
    maxBuffer: 128 * 1024,
    timeout: 60_000,
    killSignal: "SIGKILL" as const,
  };
  if (p.model === turbo) {
    if (
      p.count > 1 ||
      !c.turboModelRoot ||
      !p.windowEnds ||
      Date.parse(p.windowEnds) <= Date.now()
    )
      throw Error();
    env.OP_TURBO_MODEL_ROOT = c.turboModelRoot;
    const fence = await execute(
      "/usr/bin/systemctl",
      ["show", "ollama.service", "-p", "ActiveState", "-p", "LoadState"],
      options,
    );
    if (
      fence.stdout.trim().split("\n").sort().join(" ") !==
      "ActiveState=inactive LoadState=masked"
    )
      throw Error();
  }
  const { stdout } = await execute(c.executable, ["describe"], options);
  const models = inventory
    .parse(JSON.parse(stdout))
    .models.filter((m) => m.id === p.model);
  if (models.length !== 1 || models[0].state !== "ready") throw Error();
  const desc = descriptor.parse(models[0].actions?.[action]);
  const {
    defaults,
    dimensions: [size],
    steps,
    seed,
    inputs,
    maxPromptBytes,
  } = desc;
  const acceptedBytes = assertCurrent();
  if (
    defaults.width !== p.size ||
    defaults.height !== p.size ||
    size.width !== p.size ||
    size.height !== p.size ||
    steps.min !== defaults.steps ||
    steps.max !== defaults.steps ||
    seed.min !== defaults.seed ||
    seed.max !== defaults.seed ||
    (p.count === 0
      ? !!inputs
      : inputs?.min !== p.count ||
        inputs.max !== p.count ||
        inputs.maxBytes > 8 << 20 ||
        inputs.maxBytes !== (p.model === base ? 8 << 20 : acceptedBytes))
  )
    throw Error();
  function assertCurrent() {
    if (
      p.model === turbo &&
      (!p.windowEnds || Date.parse(p.windowEnds) <= Date.now())
    )
      throw Error();
    if (digest(bytes(c.executable)) !== c.executableHash) throw Error();
    if (digest(bytes(configFile)) !== configDigest) throw Error();
    return checkEvidence(p, action);
  }
  const revision = digest({
    sparkPin,
    p,
    desc,
    env,
    executable: c.executable,
    executableHash: c.executableHash,
  });
  return {
    id: p.id,
    model: p.model,
    count: p.count,
    action,
    settings: defaults,
    maxBytes: inputs?.maxBytes ?? 0,
    maxPromptBytes,
    revision,
    available: true,
    assertCurrent,
    source: p.source,
    executable: c.executable,
    env,
  };
}

export class ProfileUnavailable extends Problem {
  constructor(code: "unavailable" | "vision", message: string) {
    super(503, code, message);
  }
}

function unavailable() {
  return new ProfileUnavailable(
    "unavailable",
    "No qualified profile for this model and reference count.",
  );
}

export class Profiles {
  private cache = new Map<string, { at: number; profile: Promise<Profile> }>();
  private configDigest = "";
  private verified?: Awaited<ReturnType<typeof verifyCheckpoint>> & {
    config: string;
  };
  private verifying?: Promise<void>;
  private retryAfter = 0;
  constructor(private file: string) {
    void this.verifyVision();
  }
  verifyVision() {
    return (this.verifying ??= this.verify().finally(() => {
      this.verifying = undefined;
    }));
  }
  private async verify() {
    try {
      const { visionRoot, visionManifestHash } = this.read();
      if (!visionRoot || !visionManifestHash) return;
      const config = this.configDigest;
      const result = await verifyCheckpoint(visionRoot, visionManifestHash);
      this.verified = { config, ...result };
      this.retryAfter = 0;
    } catch {
      this.verified = undefined;
      this.retryAfter = Date.now() + 60_000;
    }
  }
  private read() {
    try {
      const raw = bytes(this.file);
      const current = digest(raw);
      if (current !== this.configDigest) {
        this.cache.clear();
        this.retryAfter = 0;
        this.configDigest = current;
      }
      return config.parse(JSON.parse(raw.toString()));
    } catch {
      throw unavailable();
    }
  }
  private resolve(c: Config, p: Entry, force: boolean) {
    const key = p.id;
    const cached = this.cache.get(key);
    if (
      !force &&
      cached &&
      Date.now() - cached.at < 60_000 &&
      (!p.windowEnds || Date.parse(p.windowEnds) > Date.now())
    )
      return cached.profile;
    const profile = discover(c, p, this.file, this.configDigest);
    this.cache.set(key, { at: Date.now(), profile });
    return profile;
  }
  async list(force = false): Promise<QualifiedProfile[]> {
    const c = this.read();
    return Promise.all(
      c.profiles.map(async (p) => {
        try {
          const { env, executable, source, assertCurrent, ...safe } =
            await this.resolve(c, p, force);
          return QualifiedProfile.parse(safe);
        } catch {
          return QualifiedProfile.parse({
            id: p.id,
            model: p.model,
            count: p.count,
            action: p.count ? "edit" : "generate",
            available: false,
            reason:
              p.model === turbo
                ? "Check Turbo acceptance, evaluation window and text service fence."
                : "Check Spark installation and qualification.",
            maxBytes: 0,
            maxPromptBytes: 2048,
            revision: digest(p),
          });
        }
      }),
    );
  }
  async select(model: string, count: number, force = false) {
    if (model === turbo && count > 1)
      throw new Problem(
        422,
        "turbo_inputs",
        "Turbo accepts one photo or one parent. Switch to base Qwen for more inputs.",
      );
    const c = this.read(),
      p = c.profiles.find((e) => e.count === count && e.model === model);
    if (!p) throw unavailable();
    try {
      return await this.resolve(c, p, force);
    } catch {
      throw unavailable();
    }
  }
  vision() {
    const { visionRoot, visionManifestHash, runtime, gpuLock } = this.read();
    if (!visionRoot || !visionManifestHash)
      throw new ProfileUnavailable(
        "vision",
        "The local vision model or manifest is not configured.",
      );
    const verified = this.verified;
    const assertCurrent = () => {
      try {
        this.read();
        if (!verified || verified.config !== this.configDigest) throw Error();
        verified.assertCurrent();
      } catch {
        if (this.verified === verified) {
          this.verified = undefined;
          if (Date.now() >= this.retryAfter) void this.verifyVision();
        }
        throw new ProfileUnavailable(
          "vision",
          "Vision checkpoint unavailable or still being verified. Try again later.",
        );
      }
    };
    assertCurrent();
    return {
      visionRoot,
      runtime,
      gpuLock,
      revision: verified!.revision,
      assertCurrent,
    };
  }
  paused(model: string) {
    try {
      const c = this.read();
      if (statSync(c.pause, { throwIfNoEntry: false })) return true;
      return c.profiles.some((p) => {
        if (
          statSync(join(p.state, "admissions-suspended"), {
            throwIfNoEntry: false,
          })
        )
          return true;
        const fault = statSync(
          join(p.state, "qualified-images", model + ".fault"),
          { throwIfNoEntry: false },
        );
        return !!fault && Date.now() - fault.mtimeMs < 60_000;
      });
    } catch {
      return true;
    }
  }
}
