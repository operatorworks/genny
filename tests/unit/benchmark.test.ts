import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  chmodSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The standalone benchmark is run directly by Node.
import * as protocol from "../benchmark/protocol.mjs";
const { score, submit, read, guard, validate, isolation } = protocol;
const dirs: string[] = [];
function temp() {
  const path = mkdtempSync(realpathSync(tmpdir()) + "/qualification-");
  dirs.push(path);
  return path + "/fixture.json";
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function ratings(target: number, identity = 8) {
  return Array.from({ length: 8 }, (_, i) => ({
    first: true,
    second: i < target,
    identity: i < identity,
    substitution: false,
    clothing: false,
    scene: false,
    markings: false,
    other: false,
  }));
}
function pairs(treatment = ratings(6, 7), control = ratings(4)) {
  return [0, 4].map((i) => ({
    control: control.slice(i, i + 4),
    treatment: treatment.slice(i, i + 4),
  }));
}
it("requires both attributes and the paired margin across two full grids", () => {
  expect(score(pairs())).toMatchObject({
    pass: true,
    treatment: { samples: 8, target: 6, identities: 7 },
  });
  expect(score(pairs(ratings(5), ratings(2))).pass).toBe(false);
  expect(score(pairs(ratings(6), ratings(5))).pass).toBe(false);
  expect(score(pairs(ratings(8), ratings(7))).ceiling).toBe(true);
  expect(score(pairs(ratings(8, 6))).pass).toBe(false);
  expect(() => score(pairs().slice(1))).toThrow();
  expect(() => score(pairs(ratings(8).slice(1)))).toThrow();
});
it("rejects substitution and counts secondary leakage once per tile", () => {
  const tiles = ratings(7);
  tiles[0].scene = tiles[0].markings = true;
  expect(score(pairs(tiles)).pass).toBe(true);
  tiles[1].clothing = true;
  expect(score(pairs(tiles)).pass).toBe(false);
  tiles[1].clothing = false;
  tiles[0].substitution = true;
  expect(score(pairs(tiles)).pass).toBe(false);
});
it.each(["response lost", "invalid checkpoint"])(
  "resumes after %s",
  async (fault) => {
    const path = temp();
    const payload = {
      command: { kind: "grid" },
      directives: ["a", "b", "c", "d"],
      expectedRevision: "a".repeat(64),
      digest: "b".repeat(64),
    };
    const prepare = vi.fn(() => ({ route: "batches", payload }));
    const batch = { id: randomUUID() };
    const post = vi.fn(async (route: string, body: string, key: string) => {
      expect(read(path)).toMatchObject({ route, body, key });
      if (post.mock.calls.length === 1) {
        if (fault === "invalid checkpoint") return { id: "" };
        throw Error(fault);
      }
      return batch;
    });
    await expect(submit(path, prepare, post)).rejects.toThrow();
    expect(read(path).body).toBe(JSON.stringify(payload));
    expect((await submit(path, prepare, post)).id).toBe(batch.id);
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
    expect((await submit(path, prepare, post)).id).toBe(batch.id);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(2);
  },
);
it("resumes an interruption before the first POST without a second preview", async () => {
  const path = temp();
  const prepare = vi.fn(() => ({
    route: "batches",
    payload: { digest: "a".repeat(64) },
  }));
  await expect(
    submit(path, prepare, () => {
      throw Error("crash");
    }),
  ).rejects.toThrow("crash");
  const pending = read(path);
  const id = randomUUID();
  const post = vi.fn(() => ({ id }));
  await submit(path, prepare, post);
  expect(post).toHaveBeenCalledWith("batches", pending.body, pending.key);
  expect(prepare).toHaveBeenCalledTimes(1);
});
it("stops on stale isolation, missing lease, lost reserve or memory deferral", () => {
  const file = temp();
  const origin = "https://fixture.invalid",
    data = "/disposable";
  const gate = {
    origin,
    data,
    exclusive: true,
    gpuLease: true,
    localExtraction: true,
    workerPinned: true,
    baseCounts: true,
    reserveGiB: 35,
    memoryGuard: false,
    sampledAt: Date.now(),
    memAvailableKiB: 36 * 1024 ** 2,
  };
  writeFileSync(file + ".window", JSON.stringify(gate));
  expect(isolation(file, origin, data)).toBe(gate.memAvailableKiB);
  for (const patch of [
    { sampledAt: Date.now() - 20000 },
    { gpuLease: false },
    { memoryGuard: true },
    { exclusive: false },
    { reserveGiB: 34 },
    { memAvailableKiB: 1 },
    { localExtraction: false },
    { origin: "wrong" },
  ]) {
    writeFileSync(file + ".window", JSON.stringify({ ...gate, ...patch }));
    expect(() => isolation(file, origin, data)).toThrow();
  }
});
it("requires a private fixture, disposable HTTPS origin, auth and explicit opt-in", () => {
  const file = temp();
  writeFileSync(file, "[]", { mode: 0o600 });
  const origin = "https://fixture.invalid";
  const env = {
    GENNY_ROLE_FIXTURES: file,
    GENNY_DATA: "/disposable",
    GENNY_COOKIE: "fixture",
    GENNY_ORIGIN: origin,
    GENNY_DISPOSABLE_ORIGIN: origin,
    OP_SPARK_E2E: "1",
  };
  expect(guard(env).origin).toBe(origin);
  for (const key of Object.keys(env))
    expect(() => guard({ ...env, [key]: "" })).toThrow();
  expect(() =>
    guard({ ...env, GENNY_DISPOSABLE_ORIGIN: "https://other.invalid" }),
  ).toThrow();
  expect(() =>
    guard({ ...env, GENNY_COOKIE: "", GENNY_NETBIRD: "1", GENNY_HOST: "-bad" }),
  ).toThrow();
  chmodSync(file, 0o644);
  expect(() => guard(env)).toThrow();
});
it("rejects changed controls, image order, and repeated directions", () => {
  const draft = {
    model: "qwen-image-21",
    character: [randomUUID()],

    scene: [],
    savedPromptIds: [],
    freeText: "intent",
  };
  const control = {
    command: { kind: "grid", draft },
    inputs: [...draft.character],
    profileId: randomUUID(),
    revision: "a".repeat(64),
    bindings: ["identity"],
  };
  const treatment = structuredClone(control);
  const c = {
    key: "a",
    identity: true,
    target: "scene",
    role: "scene",
    representation: "photo",
    attributes: ["a", "b"],
    forbidden: ["x", "y"],
    directions: ["a", "b", "c", "d"],
    control,
    treatment,
  };
  const reviewed = {
    ...c,
    role: "style",
    target: "style",
    review: { assetId: randomUUID(), text: "Ink" },
  };
  validate([reviewed]);
  const styled = structuredClone(reviewed);
  for (const arm of [styled.control, styled.treatment])
    Object.assign(arm.command.draft, { style: { name: "Ink", text: "Ink" } });
  expect(() => validate([styled])).toThrow();
  const image = randomUUID();
  Object.assign(treatment.command.draft, { scene: [image] });
  treatment.inputs.push(image);
  validate([c]);
  expect(() =>
    validate([{ ...c, directions: ["a", "a", "b", "c"] }]),
  ).toThrow();
  treatment.inputs.reverse();
  expect(() => validate([c])).toThrow();
  treatment.inputs.reverse();
  control.command.draft.freeText = "different";
  expect(() => validate([c])).toThrow();
});

// @ts-expect-error The operator entry point is native ESM.
import { run, grade } from "../reference-benchmark.mjs";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { base, imageUrl, type Batch, type Command } from "@genny/contracts";

it("runs synthetic paired grids through the journal, pixel checks and blind scoring", async () => {
  const file = temp();
  const origin = "https://fixture.invalid",
    data = "/disposable";
  const env = {
    GENNY_ROLE_FIXTURES: file,
    GENNY_DATA: data,
    GENNY_COOKIE: "fixture",
    GENNY_ORIGIN: origin,
    GENNY_DISPOSABLE_ORIGIN: origin,
    OP_SPARK_E2E: "1",
  };
  const revision = "a".repeat(64);
  const settings = { width: 2, height: 2, steps: 4, seed: 7 };
  const profiles = [0, 1].map((count) => ({
    id: randomUUID(),
    model: base,
    revision,
    settings,
    count,
    available: true,
  }));
  const directions = ["left", "right", "up", "down"];
  const cases = ["a", "b"].map((key) => {
    const character = randomUUID();
    const arm = (count: number) => ({
      command: {
        kind: "grid",
        draft: {
          model: base,
          character: count ? [character] : [],

          scene: [],
          freeText: "portrait",
          savedPromptIds: [],
        },
      },
      profileId: profiles[count].id,
      revision,
      inputs: count ? [character] : [],
      bindings: count ? ["identity"] : [],
    });
    return {
      key,
      role: "character",
      representation: "photo",
      identity: true,
      target: "subject",
      attributes: ["eyes", "nose"],
      forbidden: ["coat", "city"],
      directions,
      control: arm(0),
      treatment: arm(1),
    };
  });
  writeFileSync(file, JSON.stringify(cases), { mode: 0o600 });
  writeFileSync(
    file + ".window",
    JSON.stringify({
      origin,
      data,
      exclusive: true,
      gpuLease: true,
      localExtraction: true,
      workerPinned: true,
      baseCounts: true,
      reserveGiB: 35,
      memoryGuard: false,
      sampledAt: Date.now(),
      memAvailableKiB: 75 * 1024 ** 2,
    }),
  );
  const images = await Promise.all(
    directions.map((_, i) =>
      sharp({
        create: {
          width: 2,
          height: 2,
          channels: 3,
          background: { r: i * 50, g: 0, b: 0 },
        },
      })
        .png()
        .toBuffer(),
    ),
  );
  const hash = createHash("sha256").update(images[0]).digest("hex");
  const batches = new Map<string, Batch>();
  const outputs = new Map<string, Buffer>();
  const effectivePrompts = directions.map((d) => "portrait identity " + d);
  const transport = vi.fn((url: string, { body }: { body?: string }) => {
    const route = url.slice(origin.length + "/api/v1/".length);
    if (route === "profiles") return Response.json(profiles);
    if (route === "jobs?view=active") return Response.json({ items: [] });
    if (route === "preview")
      return Response.json({
        directives: directions,
        effectivePrompts,
        remainingBytes: [1, 1, 1, 1],
        revision,
        digest: hash,
      });
    if (route === "batches") {
      const command: Command = JSON.parse(body!).command;
      if (command.kind !== "grid") throw Error();
      const draft = command.draft;
      expect(draft.outfit).toEqual([]);
      expect(draft.object).toEqual([]);
      const id = randomUUID();
      const slots = images.map((image, index) => {
        const outputId = randomUUID();
        outputs.set(imageUrl(outputId), image);
        return {
          index,
          outputId,
          attempts: [
            {
              id: randomUUID(),
              state: "succeeded" as const,
              cancelRequested: false,
              effectivePrompt: effectivePrompts[index],
            },
          ],
        };
      });
      const inputs = draft.character.map((id) => ({
        kind: "asset" as const,
        asset: {
          id,
          name: "a",
          archived: false,
          role: "character" as const,
          width: 2,
          height: 2,
          imageUrl: imageUrl(id),
        },
        hash,
        preparedHash: hash,
      }));
      batches.set("batches/" + id, {
        id,
        kind: "grid",
        revision: 1,
        createdAt: new Date().toISOString(),
        status: "complete",
        slots,
        snapshot: {
          draft,
          text: "portrait identity",
          prompts: [],
          inputs,
          settings,
          profileId: profiles[inputs.length].id,
          revision,
          directives: directions,
        },
      });
      return Response.json({ id });
    }
    if (batches.has(route)) return Response.json(batches.get(route));
    if (route.endsWith("/inputs/0/image"))
      return new Response(new Uint8Array(images[0]));
    const image = outputs.get(new URL(url).pathname);
    if (!image) throw Error("unexpected local route");
    return new Response(new Uint8Array(image));
  });
  protocol.validatePairs(cases);
  expect(() => protocol.validatePairs([cases[0]])).toThrow();
  expect(() =>
    protocol.validatePairs([cases[0], { ...cases[0], key: "z" }]),
  ).toThrow();
  await run(env, transport);
  expect(batches.size).toEqual(4);
  const dir = file + ".run/";
  const blind = read(dir + "blind.json");
  for (const row of blind) {
    const treatment = read(dir + row.key + ".treatment.result").tiles.map(
      (t: { token: string }) => t.token,
    );
    expect(row.tiles).toHaveLength(8);
    row.ownerReviewed = true;
    row.verdict = "pass";
    row.ambiguous = false;
    for (const tile of row.tiles) {
      expect(tile).not.toHaveProperty("arm");
      const match = treatment.includes(tile.token);
      Object.assign(tile, ratings(8)[0], {
        identity: match,
        second: match,
      });
    }
  }
  writeFileSync(dir + "blind.json", JSON.stringify(blind));
  await run(env, transport);
  expect(batches.size).toEqual(4);
  grade(env);
  expect(read(dir + "scores.json")).toMatchObject([
    { candidate: "character/photo", pass: true },
  ]);
});
