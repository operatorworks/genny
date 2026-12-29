import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base, turbo } from "@genny/contracts";
import sharp from "sharp";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { makeConfig } from "../fixtures/profiles.js";
import { digest } from "../../apps/server/src/common.js";
import {
  Profiles,
  checkProjection,
} from "../../apps/server/src/inference/profiles.js";
import { compile, prepare } from "../../apps/server/src/inference/compile.js";
import { runJob } from "../../apps/server/src/inference/spark.js";

let root: string, profiles: Profiles, file: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "genny-inference-"));
  file = makeConfig(root);
  profiles = new Profiles(file);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("discovers only qualified actions, masks private configuration and routes by exact count", async () => {
  const list = await profiles.list();
  expect(list).toHaveLength(11);
  expect(JSON.stringify(list)).not.toContain(root);
  for (const count of [0, 1, 3, 4, 10]) {
    const p = await profiles.select(base, count);
    expect(p.settings).toEqual({
      width: 512,
      height: 512,
      steps: 25,
      seed: 42,
    });
    expect(p.action).toBe(count ? "edit" : "generate");
    expect(p.env.OP_SPARK_STATE).toBe(join(root, String(count || 1)));
    expect(p.env.OP_TURBO_MODEL_ROOT).toBeUndefined();
  }
  await expect(profiles.select(base, 11)).rejects.toMatchObject({
    status: 503,
  });
  await expect(profiles.select(turbo, 2)).rejects.toMatchObject({
    status: 422,
  });
});
it("revalidates before launch and rejects unapproved configuration or evidence drift", async () => {
  await profiles.select(base, 3);
  writeFileSync(
    join(root, "3/describe.json"),
    JSON.stringify({ version: 1, complete: false, models: [] }),
  );
  await expect(profiles.select(base, 3, true)).rejects.toMatchObject({
    status: 503,
  });
  writeFileSync(join(root, "2/qualified-images", base + ".json"), "{}");
  await expect(profiles.select(base, 2, true)).rejects.toMatchObject({
    status: 503,
  });
  const c = JSON.parse(readFileSync(file, "utf8"));
  c.profiles[1].size = 1024;
  writeFileSync(file, JSON.stringify(c));
  await expect(profiles.select(base, 1, true)).rejects.toMatchObject({
    status: 503,
  });
  c.profiles = [];
  writeFileSync(file, JSON.stringify(c));
  await expect(profiles.select(base, 4, true)).rejects.toMatchObject({
    status: 503,
  });
});
it("counts UTF-8 bytes, freezes edited directives and rotates the bank on reroll", async () => {
  const profile = await profiles.select(base, 0);
  const set = compile("winter", profile);
  expect(new Set(set.directives).size).toBe(4);
  expect(compile("winter", profile, set.directives)).toEqual(set);
  expect(() =>
    compile("winter", profile, set.directives, set.directives),
  ).toThrow();
  const next = compile("winter", profile, undefined, set.directives);
  expect(next.directives.every((d) => !set.directives.includes(d))).toBe(true);
  expect(
    compile("😊".repeat(512), profile, [], [], true).remainingBytes,
  ).toEqual([0]);
  expect(() =>
    compile("😊".repeat(512) + "a", profile, [], [], true),
  ).toThrow();
  const directions = ["a", "b", "c", "😊😊"];
  const cost =
    Buffer.byteLength(compile("x", profile, directions).effectivePrompts[3]) -
    1;
  expect(() => compile("😊".repeat(512), profile, directions)).toThrow(
    "2048 UTF-8 byte limit by " + cost + " bytes",
  );
});
it("fits to approved Turbo dimensions before enforcing byte limits", async () => {
  const p = {
    ...(await profiles.select(base, 1)),
    model: turbo as typeof turbo,
    source: { width: 128, height: 128 },
  };
  const png = await sharp({
    create: { width: 10, height: 5, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const fitted = await prepare(png, p);
  expect(await sharp(fitted).metadata()).toMatchObject({
    width: 128,
    height: 128,
  });
  expect(fitted.length).toBeGreaterThan(png.length);
  await expect(
    prepare(png, { ...p, maxBytes: png.length }),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    prepare(png, { ...p, source: { width: -1, height: 1 } }),
  ).rejects.toMatchObject({ status: 422 });
});
const control = () => ({
  signal: new AbortController().signal,
  admitted: () => true,
  running: () => true,
  started: vi.fn(),
});

it("spools ordered files in a fresh private cwd and removes settled work", async () => {
  const p = await profiles.select(base, 3);
  const inputs = await Promise.all(
    ["red", "green", "blue"].map((background) =>
      sharp({ create: { width: 8, height: 8, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
  const child = control();
  const output = await runJob(root, p, "winter", inputs, 3000, child);
  expect(Buffer.isBuffer(output)).toBe(true);
  expect(child.started).toHaveBeenCalledOnce();
  const record = JSON.parse(readFileSync(join(root, "jobs.jsonl"), "utf8"));
  expect(record.hashes).toEqual(inputs.map(digest));
  expect(record.cwd).toContain("/job-");
  expect(existsSync(record.cwd)).toBe(false);
});
it.each([
  ["busy", "busy"],
  ["latebusy", "failed"],
  ["oom", "resource_exhausted"],
  ["earlyoom", "failed"],
  ["signal", "uncertain"],
  ["nostart", "failed"],
  ["twice", "failed"],
  ["fail", "failed"],
  ["symlink", "failed"],
  ["invalid", "failed"],
  ["wrongsize", "failed"],
  ["timeout", "uncertain"],
])("handles %s", async (mode, expected) => {
  const p = await profiles.select(base, 0);
  writeFileSync(join(root, "mode"), mode);
  expect(
    await runJob(
      root,
      p,
      "winter",
      [],
      mode === "timeout" ? 250 : 3000,
      control(),
    ),
  ).toBe(expected);
});

it("checks Turbo dimensions and byte budget against the accepted projection", () => {
  const source = { width: 640, height: 480 };
  const report = {
    control: {
      model: turbo,
      operation: "edit",
      size: 512,
      frames: [{ length: 37010, dimensions: [640, 480] }],
    },
  };
  expect(checkProjection(report, source, "edit", 512)).toBe(37010);
  expect(() =>
    checkProjection(report, { ...source, width: 641 }, "edit", 512),
  ).toThrow();
  expect(() => checkProjection(report, undefined, "generate", 512)).toThrow();
});
it("does not start if evidence is withdrawn while spooling inputs", async () => {
  const p = await profiles.select(base, 0);
  rmSync(join(root, "1/qualified-images", base + ".json"));
  expect(await runJob(root, p, "winter", [], 3000, control())).toBe("failed");
  expect(existsSync(join(root, "jobs.jsonl"))).toBe(false);
});

it("does not dispatch a removed profile after selection", async () => {
  const p = await profiles.select(base, 0);
  const config = JSON.parse(readFileSync(file, "utf8"));
  config.profiles.shift();
  writeFileSync(file, JSON.stringify(config));
  expect(await runJob(root, p, "winter", [], 3000, control())).toBe("failed");
  expect(existsSync(join(root, "jobs.jsonl"))).toBe(false);
});

it("stops a worker if the monitored reserve is lost and requires recovery", async () => {
  const profile = await profiles.select(base, 0);
  writeFileSync(join(root, "mode"), "timeout");
  const check = vi.fn(() => false);
  expect(
    await runJob(root, profile, "winter", [], 5000, {
      ...control(),
      running: check,
    }),
  ).toBe("uncertain");
  expect(check).toHaveBeenCalledOnce();
});
