import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import { Batch, Preview, id } from "@genny/contracts";
import { planGripEdits } from "../apps/server/dist/inference/grips.js";
import { blendDetails } from "./grip-study.mjs";
import {
  arms,
  openTrial,
  runAssignments,
  pin,
  directory,
  shuffle,
  gradeArm,
} from "./heretic-binding.mjs";
import { privateFixture, read, write, submit } from "./benchmark/protocol.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
// Five layouts with both assignments. Preserve the full qualification matrix separately.
const selection = [0, 1, 7, 8, 9, 10, 11, 12, 20, 21];
const asset = (idValue) => "assets/" + id.parse(idValue) + "/image";
function preserve(path, bytes) {
  if (existsSync(path)) assert.equal(sha(readFileSync(path)), sha(bytes));
  else writeFileSync(path, bytes, { flag: "wx", mode: 0o600, flush: true });
}
function sources(base) {
  privateFixture(base + "/freeze");
  const records = read(base + "/freeze"),
    order = read(base + "/order");
  assert.equal(records.length, selection.length);
  assert.deepEqual(
    order.map((r) => r.i).sort((a, b) => a - b),
    selection.map((_, i) => i),
  );
  assert.equal(
    new Set(order.map((r) => id.parse(r.token))).size,
    records.length,
  );
  return { records, order };
}
async function freezeShot(session, base, record, entry, arm) {
  const { api, image, profile } = session;
  const { board, payload, prompt } = record;
  assert.deepEqual(payload.command, arm.command);
  const path = base + "/" + entry.token;
  const stored = read(path);
  assert.deepEqual(JSON.parse(stored.body), payload);
  const route = "batches/" + id.parse(stored.id);
  const batch = Batch.parse(await api(route)),
    s = batch.snapshot;
  assert(
    batch.status === "complete" &&
      batch.kind === "grid" &&
      batch.id === stored.id &&
      s.profileId === profile.id &&
      s.revision === profile.revision &&
      s.text === prompt,
  );
  assert.deepEqual(s.settings, profile.settings);
  assert.deepEqual(s.draft.mapped, payload.command.draft.mapped);
  assert.deepEqual(s.inputs, [board]);
  assert.equal(sha(await image(route + "/inputs/0/image")), board.preparedHash);
  const parentId = batch.slots[0].outputId,
    parent = await image(asset(parentId));
  assert.equal(sha(parent), read(path + ".result").output);
  const photos = new Map();
  for (const { asset: ref, hash } of s.characters) {
    const photo = await image(asset(ref.id));
    assert.equal(sha(photo), hash);
    photos.set(hash, photo);
  }
  const plans = await planGripEdits(s, parentId, parent, (h) => photos.get(h), {
    mirrorGrips: session.spec.mirrorGrips === true,
    shoulders: session.spec.shoulderContacts === true,
  });
  const edits = [];
  for (const { owners, command } of plans) {
    const preview = Preview.parse(
      await api("preview", JSON.stringify(command)),
    );
    assert(
      preview.revision === s.revision &&
        !preview.directives.length &&
        preview.effectivePrompts.length === 1,
    );
    const { left, top, size } = command.region;
    const crop = await sharp(parent)
      .extract({ left, top, width: size, height: size })
      .resize(512)
      .flop(command.region.mirror === true)
      .removeAlpha()
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer();
    assert(crop.length <= profile.maxBytes);
    edits.push({
      owners,
      preparedHash: sha(crop),
      prompt: preview.effectivePrompts[0],
      payload: {
        command,
        digest: preview.digest,
        directives: [],
        expectedRevision: preview.revision,
      },
    });
  }
  return { parentId, hash: sha(parent), edits };
}
async function refine(session, path, edit) {
  const { api, image, spec, profile, samples } = session;
  const { payload, prompt, preparedHash } = edit;
  const prior = existsSync(path) ? read(path) : undefined;
  if (prior) {
    assert.equal(prior.route, "batches");
    assert.equal(prior.body, JSON.stringify(payload));
  }
  samples.length = 0;
  const active = await api("jobs?view=active");
  assert(
    !active.cursor &&
      active.items.every(
        (j) =>
          j.kind === "generate" &&
          prior &&
          (!prior.id || j.batchId === prior.id),
      ),
  );
  const entry = await submit(path, () => ({ route: "batches", payload }), api);
  assert(active.items.every((j) => j.batchId === entry.id));
  const route = "batches/" + id.parse(entry.id),
    deadline = Date.now() + spec.budgetMs;
  for (;;) {
    const batch = Batch.parse(await api(route)),
      s = batch.snapshot;
    assert(
      batch.id === entry.id &&
        batch.kind === "refine" &&
        batch.parentOutputId === payload.command.parentOutputId,
    );
    assert(
      s.revision === profile.revision &&
        s.profileId === profile.id &&
        s.text === prompt &&
        s.inputs[0].preparedHash === preparedHash,
    );
    assert.deepEqual(s.region, payload.command.region);
    assert.deepEqual(s.settings, profile.settings);
    const slot = batch.slots[0];
    assert(
      slot.attempts.length === 1 && slot.attempts[0].effectivePrompt === prompt,
    );
    if (batch.status === "active") {
      assert(Date.now() < deadline);
      await wait(1000);
      continue;
    }
    assert(
      batch.status === "complete" && slot.attempts[0].state === "succeeded",
    );
    assert.equal(sha(await image(route + "/inputs/0/image")), preparedHash);
    const bytes = await image(asset(slot.outputId));
    if (!existsSync(path + ".result"))
      write(path + ".result", {
        output: sha(bytes),
        elapsedMs: Date.now() - entry.start,
        resumed: !!prior,
        minAvailableKiB: Math.min(...samples),
      });
    assert.equal(sha(bytes), read(path + ".result").output);
    const shoulder = edit.owners[1].joint < 13;
    return {
      ...s.region,
      bytes: s.region.mirror
        ? await sharp(bytes).flop().png().toBuffer()
        : bytes,
      radius: shoulder ? 34 : 28,
      feather: 7,
      protectBackdrop: shoulder,
    };
  }
}
export async function runGripTrial(env, base, transport = fetch) {
  const session = await openTrial(env, transport);
  if (base === undefined) {
    base = session.file + ".grips";
    await runAssignments(
      session,
      selection.map((i) => session.cases[i]),
      base,
    );
  }
  const { records, order } = sources(base);
  const dir = base + "/details";
  directory(dir);
  directory(dir + "/blind");
  pin(dir + "/manifest", {
    origin: session.origin,
    data: session.data,
    profile: session.profile,
    fixture: sha(readFileSync(session.file)),
    selection,
    records,
    order,
  });
  const plans = [];
  for (const entry of order) {
    const { i } = entry;
    if (i % 2) {
      assert.equal(records[i].prompt, records[i - 1].prompt);
      assert.deepEqual(records[i].board.targets, records[i - 1].board.targets);
    }
    plans.push(
      await freezeShot(
        session,
        base,
        records[i],
        entry,
        session.cases[selection[i]],
      ),
    );
  }
  pin(dir + "/freeze", plans);
  if (!existsSync(dir + "/order"))
    write(
      dir + "/order",
      shuffle(plans.map((_, index) => ({ index, token: randomUUID() }))),
    );
  const shuffled = read(dir + "/order");
  assert.deepEqual(
    shuffled.map((r) => r.index).sort((a, b) => a - b),
    plans.map((_, i) => i),
  );
  assert.equal(
    new Set(shuffled.map((r) => id.parse(r.token))).size,
    plans.length,
  );
  for (const { index, token } of shuffled) {
    const { parentId, hash, edits } = plans[index];
    const parent = await session.image(asset(parentId));
    assert.equal(sha(parent), hash);
    const patches = [];
    for (const [i, edit] of edits.entries())
      patches.push(await refine(session, dir + "/" + token + "-" + i, edit));
    const final = patches.length ? await blendDetails(parent, patches) : parent;
    const file = dir + "/blind/" + token;
    preserve(file + ".png", final);
    pin(dir + "/" + token + ".result", {
      hash: sha(final),
      parent: hash,
      count: patches.length,
    });
    const targets = records[order[index].i].board.targets.map((t) => t.points);
    if (!existsSync(file + ".json"))
      write(file + ".json", {
        targets,
        count: null,
        contact: null,
        contactQuality: null,
        handIdentity: null,
        limbs: null,
        anatomy: null,
        clean: null,
        background: null,
        people: targets.map(() => ({
          characterAssetId: null,
          face: null,
          hair: null,
          body: null,
          outfit: null,
          points: Array(33).fill(null),
        })),
      });
  }
}
export function scoreGripTrial(file, base, exportPath) {
  privateFixture(file);
  const { records, order } = sources(base),
    dir = base + "/details";
  const manifest = read(dir + "/manifest");
  assert.equal(manifest.fixture, sha(readFileSync(file)));
  assert.deepEqual(manifest.records, records);
  assert.deepEqual(manifest.order, order);
  assert.deepEqual(manifest.selection, selection);
  const cases = arms(read(file)),
    sheets = read(exportPath),
    shuffled = read(dir + "/order");
  assert.deepEqual(
    shuffled.map((r) => r.index).sort((a, b) => a - b),
    records.map((_, i) => i),
  );
  assert.equal(
    new Set(shuffled.map((r) => id.parse(r.token))).size,
    records.length,
  );
  assert.deepEqual(
    Object.keys(sheets).sort(),
    shuffled.map((r) => r.token).sort(),
  );
  const results = shuffled.map(({ index, token }) => {
    const i = order[index].i,
      record = records[i],
      arm = cases[selection[i]],
      sheet = sheets[token];
    const result = read(dir + "/" + token + ".result");
    assert.deepEqual(record.payload.command, arm.command);
    assert.equal(
      result.hash,
      sha(readFileSync(dir + "/blind/" + token + ".png")),
    );
    assert.deepEqual(
      sheet.targets,
      record.board.targets.map((t) => t.points),
    );
    const grade = gradeArm(arm, record.board, 512, sheet);
    assert.equal(typeof sheet.handIdentity, "boolean");
    return {
      token,
      ...grade,
      handIdentity: sheet.handIdentity,
      pass: grade.pass && sheet.handIdentity,
    };
  });
  write(dir + "/scores", results);
  assert(results.every((r) => r.pass));
}
if (import.meta.main) {
  process.umask(0o077);
  if (process.argv[2] === "score")
    scoreGripTrial(
      process.env.GENNY_ROLE_FIXTURES,
      process.argv[3],
      process.argv[4],
    );
  else await runGripTrial(process.env, process.argv[2]);
}
