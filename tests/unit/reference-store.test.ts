import { mkdirSync, copyFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  readdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { base } from "@genny/contracts";
import { test, expect, beforeEach, afterEach } from "vitest";
import { Store } from "../../apps/server/src/store.js";
import { events } from "../../apps/server/src/events.js";
import { routes } from "../../apps/server/src/routes.js";
import { Queue } from "../../apps/server/src/queue.js";
import { Profiles } from "../../apps/server/src/inference/profiles.js";
import { makeConfig, makeVisionConfig } from "../fixtures/profiles.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "reference-store-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test.each([0o700, 0o500])(
  "refuses a closed WAL library without creating sidecars (mode %i)",
  (mode) => {
    const db = new DatabaseSync(join(root, "genny.sqlite"));
    db.exec("PRAGMA journal_mode=WAL; PRAGMA user_version=4");
    db.close();
    const before = readdirSync(root);
    chmodSync(root, mode);
    try {
      expect(() => new Store(root)).toThrow(/fresh data root/);
      expect(readdirSync(root)).toEqual(before);
    } finally {
      chmodSync(root, 0o700);
    }
  },
);

function legacy(version: number) {
  const db = new DatabaseSync(join(root, "genny.sqlite"));
  for (const file of ["001-initial", "002-prompt-reference"].slice(0, version))
    db.exec(readFileSync("apps/server/migrations/" + file + ".sql", "utf8"));
  return db;
}

test.each([1, 3, 4])("leaves schema %i untouched", (version) => {
  const db = legacy(Math.min(version, 2));
  if (version >= 3)
    db.exec(
      readFileSync("apps/server/migrations/003-reference-roles.sql", "utf8"),
    );
  if (version === 4)
    db.exec(readFileSync("apps/server/migrations/004-board.sql", "utf8"));
  db.close();
  const path = join(root, "genny.sqlite"),
    before = readFileSync(path);
  expect(() => new Store(root)).toThrow(/fresh data root/);
  expect(readFileSync(path)).toEqual(before);
  const reopened = legacy(0);
  try {
    expect(reopened.prepare("PRAGMA user_version").get()?.user_version).toBe(
      version,
    );
    expect(
      reopened.prepare("PRAGMA integrity_check").get()?.integrity_check,
    ).toBe("ok");
  } finally {
    reopened.close();
  }
});

test("refuses a populated legacy library, preserving pending retries and snapshot bytes", () => {
  const db = legacy(2);
  const asset = randomUUID(),
    batch = randomUUID(),
    prompt = randomUUID();
  const hash = "f".repeat(64);
  const snapshot = JSON.stringify({
    draft: {
      model: base,
      character: [asset],

      scene: [],
      savedPromptIds: [prompt],
      freeText: "",
    },
    prompts: [{ id: prompt, name: "Old", text: "Before", archived: false }],
    inputs: [
      {
        asset: {
          id: asset,
          name: "Face",
          role: "character",
          archived: false,
          width: 3,
          height: 3,
          imageUrl: "/api/v1/assets/" + asset + "/image",
        },
        hash,
        preparedHash: hash,
      },
    ],
    text: "Before",
    settings: { width: 3, height: 3, steps: 4, seed: 5 },
    profileId: randomUUID(),
    revision: hash,
    directives: [],
  });
  db.prepare("INSERT INTO blobs VALUES(?,3,3,10)").run(hash);
  db.prepare("INSERT INTO assets VALUES(77,?,?,'character','Face',0)").run(
    asset,
    hash,
  );
  db.prepare("INSERT INTO prompts VALUES(22,?,'Old','Before',0)").run(prompt);
  db.prepare(
    "INSERT INTO batches(id,kind,snapshot,created_at) VALUES(?,'refine',?,?)",
  ).run(batch, snapshot, new Date().toISOString());
  db.prepare("INSERT INTO batch_inputs VALUES(?,0,'character',?,?)").run(
    batch,
    asset,
    hash,
  );
  db.prepare(
    "INSERT INTO slots(batch,idx,effective_prompt) VALUES(?,0,'Before')",
  ).run(batch);
  db.prepare("INSERT INTO requests VALUES('key',?,?)").run(hash, batch);
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const attempt = db.prepare(
    "INSERT INTO attempts(rowid,id,batch,idx,ordinal,state,created_at) VALUES(?,?,?,0,?,?,?)",
  );
  attempt.run(41, ids[0], batch, 0, "interrupted", 1);
  attempt.run(7, ids[1], batch, 1, "failed", 2);
  attempt.run(84, ids[2], batch, 2, "queued", 2);
  db.close();
  expect(() => new Store(root)).toThrow(/fresh data root/);
  const old = legacy(0);
  try {
    expect(old.prepare("SELECT snapshot FROM batches").get()?.snapshot).toBe(
      snapshot,
    );
    expect(
      old
        .prepare("SELECT id FROM attempts ORDER BY ordinal")
        .all()
        .map((r) => r.id),
    ).toEqual(ids);
  } finally {
    old.close();
  }
});

test("refusal leaves inconsistent legacy references untouched", () => {
  const db = legacy(2);
  db.exec(
    "PRAGMA foreign_keys=OFF; INSERT INTO assets(id,blob,role,name) VALUES('id','missing','character','broken')",
  );
  db.close();
  expect(() => new Store(root)).toThrow(/fresh data root/);
  const reopened = legacy(0);
  try {
    expect(reopened.prepare("PRAGMA user_version").get()?.user_version).toBe(2);
    expect(reopened.prepare("SELECT * FROM assets").get()?.id).toBe("id");
    expect(() => reopened.prepare("SELECT role FROM prompts")).toThrow();
    expect(() => reopened.prepare("SELECT * FROM dispatch_order")).toThrow();
  } finally {
    reopened.close();
  }
});

test("preset and prompt writes validate each member and preserve archived provenance", async () => {
  const store = new Store(root);
  const queue = new Queue(
    store,
    new Profiles(makeConfig(root)),
    () => {},
    () => {},
  );
  const origin = "https://studio.test";
  const app = routes(queue, events(), "owner", origin, false);
  const headers = { origin, "x-genny-owner": "owner" };
  const profiles = "/api/v1/character-profiles";
  const prompts = "/api/v1/prompts";
  const post = (url: string, payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url, payload, headers });
  try {
    const hash = "e".repeat(64);
    store.db.prepare("INSERT INTO blobs VALUES(?,1,1,9)").run(hash);
    function asset(role: string) {
      const id = randomUUID();
      store.db
        .prepare("INSERT INTO assets(id,blob,name,role) VALUES(?,?,?,?)")
        .run(id, hash, role, role);
      return id;
    }
    const characterId = asset("character"),
      sourceAssetId = asset("prompt-reference");
    const reference = {
      sourceAssetId,
      name: "Donor",
      role: "hair",
      text: "Red",
    };
    expect(
      (await post(prompts, { ...reference, sourceAssetId: characterId }))
        .statusCode,
    ).toBe(422);
    const hair = (await post(prompts, reference)).json();
    expect(hair).toMatchObject(reference);
    store.patch("assets", sourceAssetId, { archived: true });
    expect((await post(prompts, reference)).statusCode).toBe(409);
    expect(store.saved(hair.id)).toEqual(hair);
    const preset = {
      characterId,
      name: "Traveler",
      hairPromptId: hair.id,
      outfit: { kind: "image" as const, assetId: asset("outfit") },
    };
    expect((await app.inject({ url: profiles })).statusCode).toBe(401);
    expect((await post(profiles, { ...preset, settings: {} })).statusCode).toBe(
      422,
    );
    expect(
      (await post(profiles, { ...preset, bodyPromptId: hair.id })).statusCode,
    ).toBe(422);
    expect(
      (await post(profiles, { ...preset, characterId: randomUUID() }))
        .statusCode,
    ).toBe(404);
    const profile = (await post(profiles, preset)).json();
    expect(profile).toMatchObject(preset);
    for (let i = 0; i < 24; i++) store.createProfile(preset);
    store.patch("prompts", hair.id, { archived: true });
    expect((await post(profiles, preset)).statusCode).toBe(409);
    const patch = await app.inject({
      method: "PATCH",
      url: profiles + "/" + profile.id,
      headers,
      payload: { archived: true, name: "Retired" },
    });
    expect(patch.json()).toMatchObject({ archived: true, name: "Retired" });
    const page = (await app.inject({ url: profiles, headers })).json();
    expect(page.items).toHaveLength(24);
    const last = await app.inject({
      url: profiles + "?cursor=" + page.cursor,
      headers,
    });
    expect(last.json().items).toEqual([patch.json()]);
  } finally {
    await app.close();
    store.close();
  }
});

test("description inputs stay frozen across cancellation and only one pending job can target each role", () => {
  const store = new Store(root);
  try {
    const { db } = store;
    const hash = "d".repeat(64),
      asset = randomUUID();
    db.prepare("INSERT INTO blobs VALUES(?,1,1,9)").run(hash);
    db.prepare(
      "INSERT INTO assets(id,blob,name,role) VALUES(?,?,'Source','prompt-reference')",
    ).run(asset, hash);
    const enqueue = db.prepare(
      "INSERT INTO library_tasks(id,asset_id,input_hash,target,extractor_revision,state) VALUES(?,?,?,?,?,'queued')",
    );
    const first = randomUUID();
    enqueue.run(first, asset, hash, "style", "v1");
    expect(() => enqueue.run(randomUUID(), asset, hash, "style", "v1")).toThrow(
      /UNIQUE/,
    );
    expect(() =>
      db.exec("UPDATE library_tasks SET extractor_revision='v2'"),
    ).toThrow(/Frozen/);
    expect(() =>
      db.exec("UPDATE library_tasks SET generated_text='invalid'"),
    ).toThrow(/CHECK/);
    db.exec("UPDATE library_tasks SET state='cancelled'");
    enqueue.run(randomUUID(), asset, hash, "style", "v1");
    enqueue.run(randomUUID(), asset, hash, "hair", "v1");
    expect(
      db
        .prepare("SELECT state FROM jobs ORDER BY dispatch_seq")
        .all()
        .map((r) => r.state),
    ).toEqual(["cancelled", "queued", "queued"]);
  } finally {
    store.close();
  }
});

test("private vision availability reflects verification and subsequent changes", async () => {
  const store = new Store(root);
  const profiles = new Profiles(makeVisionConfig(root));
  const queue = new Queue(
    store,
    profiles,
    () => {},
    () => {},
  );
  const origin = "https://studio.test",
    url = "/api/v1/vision";
  const app = routes(queue, events(), "owner", origin, false);
  const available = async () =>
    (await app.inject({ url, headers: { "x-genny-owner": "owner" } })).json();
  try {
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect(await available()).toEqual({ available: false });
    await profiles.verifyVision();
    expect(await available()).toEqual({ available: true });
    rmSync(join(root, "vision", "tokenizer.json"));
    expect(await available()).toEqual({ available: false });
  } finally {
    await app.close();
    store.close();
  }
});

test("an unversioned database with existing tables is not a fresh library", () => {
  const db = legacy(0);
  db.exec("CREATE TABLE existing(id INTEGER)");
  db.close();
  const path = join(root, "genny.sqlite"),
    before = readFileSync(path);
  expect(() => new Store(root)).toThrow(/fresh data root/);
  expect(readFileSync(path)).toEqual(before);
});
test("preflight leaves a WAL without its shared memory file untouched", () => {
  const db = legacy(0);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA user_version=4");
  const snapshot = join(root, "snapshot");
  mkdirSync(snapshot);
  try {
    for (const suffix of ["", "-wal"]) {
      const name = "genny.sqlite" + suffix;
      copyFileSync(join(root, name), join(snapshot, name));
    }
  } finally {
    db.close();
  }
  expect(() => new Store(snapshot)).toThrow(/fresh data root/);
  expect(readdirSync(snapshot).sort()).toEqual([
    "genny.sqlite",
    "genny.sqlite-wal",
  ]);
});

test("schema 5 preserves assets, sequence, history and foreign keys through migration and reopen", () => {
  const db = legacy(2);
  for (const file of ["003-reference-roles", "004-board", "005-pose3d"])
    db.exec(readFileSync("apps/server/migrations/" + file + ".sql", "utf8"));
  const id = randomUUID(),
    hash = "f".repeat(64),
    output = randomUUID();
  db.prepare("INSERT INTO blobs VALUES(?,2,3,42)").run(hash);
  db.prepare(
    "INSERT INTO assets VALUES(77,?,?,'character','Face',1),(79,?,?,'output','Result',0)",
  ).run(id, hash, output, hash);
  db.prepare(
    "INSERT INTO character_profiles(id,name,character) VALUES(?,'Test',?)",
  ).run(randomUUID(), id);
  db.prepare(
    "INSERT INTO batches(id,kind,snapshot,created_at) VALUES(?,'grid','{}','2026')",
  ).run(randomUUID());
  db.close();
  for (let i = 0; i < 2; i++) {
    const store = new Store(root);
    try {
      expect(
        store.db.prepare("PRAGMA integrity_check").get()?.integrity_check,
      ).toBe("ok");
      expect(store.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(
        store.db.prepare("SELECT seq,id FROM assets ORDER BY seq").all(),
      ).toEqual([
        { seq: 77, id },
        { seq: 79, id: output },
      ]);
      expect(store.page("assets").items).toMatchObject([
        { id, name: "Face", archived: true },
      ]);
      expect(
        store.db.prepare("SELECT snapshot FROM batches").get()?.snapshot,
      ).toBe("{}");
    } finally {
      store.close();
    }
  }
});

test("owner-only image API validates fields, limits, restore and role boundaries", async () => {
  const store = new Store(root),
    origin = "https://studio.test",
    headers = { "x-genny-owner": "owner", origin };
  const app = routes(
    new Queue(
      store,
      new Profiles(makeConfig(root)),
      () => {},
      () => {},
    ),
    events(),
    "owner",
    origin,
    false,
  );
  const url = "/api/v1/assets";
  async function upload(tags: string, role = "image", duplicate = false) {
    const form = new FormData();
    form.set("name", "Photo");
    form.set("role", role);
    if (!duplicate) form.set("tags", tags);
    if (duplicate) form.append("name", "Other");
    const sharp = (await import("sharp")).default;
    form.set(
      "file",
      new Blob([
        new Uint8Array(
          await sharp({
            create: { width: 8, height: 8, channels: 3, background: "red" },
          })
            .png()
            .toBuffer(),
        ),
      ]),
      "test.png",
    );
    const r = new Response(form);
    return app.inject({
      method: "POST",
      url,
      headers: { ...headers, "content-type": r.headers.get("content-type")! },
      payload: Buffer.from(await r.arrayBuffer()),
    });
  }
  try {
    for (const r of [
      await upload("{"),
      await upload("[]", "pose"),
      await upload("[]", "image", true),
    ])
      expect(r.statusCode).toBe(422);
    const saved = await upload('[" NIGHT "]');
    expect(saved.statusCode).toBe(200);
    const { id } = saved.json();
    const use = {
      method: "POST" as const,
      url: url + "/" + id + "/use",
      payload: { role: "pose" },
    };
    expect((await app.inject(use)).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          ...use,
          headers: { ...headers, origin: "https://other.test" },
        })
      ).statusCode,
    ).toBe(403);
    const send = async (payload: object) =>
      app.inject({ ...use, headers, payload });
    const patch = async (key: string, payload: object) =>
      app.inject({ method: "PATCH", url: url + "/" + key, headers, payload });
    for (const tags of [
      ["a,b"],
      [" "],
      ["x".repeat(41)],
      Array.from({ length: 21 }, (_, i) => String(i)),
    ])
      expect((await patch(id, { name: "bad", tags })).statusCode).toBe(422);
    expect((await patch(id, { name: "Updated" })).json()).toMatchObject({
      tags: ["night"],
      name: "Updated",
    });
    expect((await send({ role: "scene" })).statusCode).toBe(422);
    expect((await send({ role: "pose", hash: "bad" })).statusCode).toBe(422);
    const ref = (await send(use.payload)).json();
    expect((await patch(ref.id, { tags: [] })).statusCode).toBe(422);
    await patch(ref.id, { archived: true });
    expect((await send(use.payload)).statusCode).toBe(409);
    expect((await send({ role: "pose", restore: true })).json()).toEqual(ref);
  } finally {
    await app.close();
    store.close();
  }
});
