import sharp from "sharp";
import { Queue } from "../../apps/server/src/queue.js";
import { Store } from "../../apps/server/src/store.js";
import { saveAsset } from "../../apps/server/src/assets.js";
import { routes } from "../../apps/server/src/routes.js";
import { events } from "../../apps/server/src/events.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base, promptRoles } from "@genny/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { describeImage } from "../../apps/server/src/inference/vision.js";
import { script } from "../../apps/server/src/inference/checkpoint.js";
import { digest } from "../../apps/server/src/common.js";
import { makeVisionConfig } from "../fixtures/profiles.js";

let root: string, profiles: Profiles;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "genny-vision-"));
  profiles = new Profiles(makeVisionConfig(root));
  await profiles.verifyVision();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const control = () => ({
  started: vi.fn(),
  admitted: () => true,
  running: () => true,
  signal: new AbortController().signal,
});

test("same-path replacement or extra configuration disables vision independently of generation", async () => {
  const old = profiles.vision();
  const model = join(root, "vision/model-00002-of-00002.safetensors");
  writeFileSync(model, "thawed");
  expect(old.assertCurrent).toThrow();
  expect(() => profiles.vision()).toThrow(/verified/);
  await profiles.verifyVision();
  expect(() => profiles.vision()).toThrow();
  await profiles.verifyVision();
  expect((await profiles.select(base, 0)).available).toBe(true);
  writeFileSync(model, "frozen");
  await profiles.verifyVision();
  expect(profiles.vision().revision).toBe(old.revision);
  writeFileSync(join(root, "vision/extra.json"), "{}");
  expect(() => profiles.vision()).toThrow();
  await profiles.verifyVision();
});
test("fixed extraction instructions cover the contract and pass role and original bytes separately", async () => {
  const keys = execFileSync("/usr/bin/python3", [
    "-c",
    `import ast,sys,json
tree=ast.parse(open(sys.argv[1]).read())
roles=next(ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and getattr(n.targets[0],"id",None)=="attributes")
print(json.dumps(["general",*roles]))`,
    script,
  ]);
  expect(JSON.parse(keys.toString())).toEqual(promptRoles);
  const png = Buffer.from("verified image bytes");
  for (const role of promptRoles) {
    const c = control();
    expect(await describeImage(profiles.vision(), png, role, c)).toEqual({
      text: role === "style" ? "Watercolor washes" : "A gold boat",
    });
    expect(c.started).toHaveBeenCalledOnce();
  }
  expect(
    readFileSync(join(root, "vision.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line)),
  ).toEqual(promptRoles.map((role) => ({ role, hash: digest(png) })));
});
test.each([
  "busy",
  "latebusy",
  "missing",
  "extra",
  "twice",
  "oversize",
  "fail",
  "split",
])(
  "bounded vision framing rejects malformed output and handles %s",
  async (mode) => {
    writeFileSync(join(root, "vision-mode"), mode);
    const c = control();
    const result = await describeImage(
      profiles.vision(),
      Buffer.from("png"),
      "general",
      c,
    );
    expect(result).toEqual(
      mode === "split"
        ? { text: "A gold boat" }
        : mode === "busy"
          ? "busy"
          : mode === "oversize"
            ? "uncertain"
            : "failed",
    );
  },
);

test("private description endpoints validate roles, replay lost acknowledgements and serialize competing saves", async () => {
  const store = new Store(root);
  const q = new Queue(
    store,
    profiles,
    () => {},
    () => {
      throw Error("unexpected recovery");
    },
  );
  const origin = "https://studio.test";
  const app = routes(q, events(), "owner", origin, false);
  try {
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "green" },
    })
      .png()
      .toBuffer();
    const asset = await saveAsset(store, png, "Reference", "prompt-reference");
    const url = "/api/v1/assets/" + asset.id + "/describe";
    const post = (
      url: string,
      payload: Record<string, unknown>,
      key: string,
      site = origin,
    ) =>
      app.inject({
        method: "POST",
        url,
        payload,
        headers: {
          origin: site,
          "x-genny-owner": "owner",
          "idempotency-key": key,
        },
      });
    for (const body of [
      { role: "character" },
      { role: "style", instruction: "extra" },
      { model: "other" },
    ])
      expect((await post(url, body, "new")).statusCode).toBe(422);
    expect(
      (await post(url, {}, "new", "https://different.test")).statusCode,
    ).toBe(403);
    expect(q.jobs("active").items).toHaveLength(0);
    const accepted = await post(url, { role: "style" }, "new");
    expect(accepted.statusCode).toBe(202);
    const { id } = accepted.json();
    const path = "/api/v1/jobs/describe/" + id;
    expect((await app.inject({ url: path })).statusCode).toBe(401);
    await q.tick();
    expect((await post(url, { role: "style" }, "new")).json()).toMatchObject({
      id,
      state: "succeeded",
    });
    expect((await post(url, {}, "new")).statusCode).toBe(409);
    const task = q.job("describe", id);
    if (task.kind !== "describe") throw Error();
    const save = path + "/review/save";
    const edit = { revision: task.revision, name: "Style", text: "Ink" };
    expect(
      (await post(save, edit, "a", "https://different.test")).statusCode,
    ).toBe(403);
    const responses = await Promise.all(
      ["a", "b"].map((key) => post(save, edit, key)),
    );
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const winner = responses.findIndex((r) => r.statusCode === 200);
    const replay = await post(save, edit, ["a", "b"][winner]);
    expect(replay.json()).toEqual(responses[winner].json());
    expect(store.page("prompts").items).toEqual([replay.json()]);
  } finally {
    await app.close();
    store.close();
  }
});

test("a queued extraction cannot silently switch to a different verified checkpoint", async () => {
  const store = new Store(root);
  const q = new Queue(
    store,
    profiles,
    () => {},
    () => {
      throw Error("unexpected recovery");
    },
  );
  try {
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "green" },
    })
      .png()
      .toBuffer();
    const asset = await saveAsset(store, png, "Reference", "prompt-reference");
    const first = q.describe("one", asset.id, "palette");
    const manifest = join(root, "vision/manifest.json");
    const config = join(root, "profiles.json");
    const previous = JSON.parse(readFileSync(config, "utf8"));
    // A new operator pin for the same files is a distinct approved installation.
    writeFileSync(manifest, readFileSync(manifest, "utf8") + "\n");
    writeFileSync(
      config,
      JSON.stringify({
        ...previous,
        visionManifestHash: digest(readFileSync(manifest)),
      }),
    );
    await profiles.verifyVision();
    await q.tick();
    expect(q.job("describe", first.id)).toMatchObject({
      state: "failed",
      reason: "stale",
    });
    const next = q.describe("two", asset.id, "palette");
    await q.tick();
    expect(q.job("describe", next.id)).toMatchObject({ state: "succeeded" });
    expect(
      readFileSync(join(root, "vision.jsonl"), "utf8").trim().split("\n"),
    ).toHaveLength(1);
  } finally {
    store.close();
  }
});
