import { projectScene } from "@genny/pose3d";
import assert from "node:assert/strict";
import { createHash, randomUUID, randomInt } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
} from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import {
  Batch,
  Command,
  Preview,
  QualifiedProfile,
  turbo,
  hash,
  id,
} from "@genny/contracts";
import {
  guard,
  isolation,
  privateFixture,
  read,
  write,
  submit,
} from "./benchmark/protocol.mjs";

const sha = (data) => createHash("sha256").update(data).digest("hex");
const traits = ["face", "hair", "body", "outfit"];
export function arms({ scenes, changes }) {
  assert.equal(scenes.length, 6);
  const result = [];
  const layouts = new Set();
  for (const [index, { command, contacts }] of scenes.entries()) {
    const { kind, draft } = Command.parse(command);
    assert(kind === "grid" && draft.mapped && draft.freeText.trim());
    const { scene, bindings } = draft.mapped,
      n = bindings.length;
    assert.equal(n, index < 3 ? 2 : 3);
    assert(bindings.every((b) => !b.overrides));
    const projected = projectScene(scene);
    layouts.add(
      JSON.stringify(
        scene.figures.map(({ rig: { slots, ...transforms } }) => transforms),
      ),
    );
    assert(Array.isArray(contacts) && contacts.length >= 2);
    for (const [i, f] of scene.figures.entries()) {
      assert(f.id === bindings[i].figureId && f.label === "ABC"[i]);
      assert(
        projected[i].points.filter(
          (j, k) =>
            !j.hidden &&
            !j.outside &&
            [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].includes(k),
        ).length >= 6,
      );
    }
    assert(new Set(contacts.map(([i]) => i)).size >= 2);
    for (const [i, j] of contacts)
      assert(
        Number.isInteger(i) &&
          Number.isInteger(j) &&
          projected[i]?.points[j] &&
          !projected[i].points[j].hidden &&
          !projected[i].points[j].outside,
      );
    function add(name, swap = false, edits = []) {
      const c = structuredClone(command),
        b = c.draft.mapped.bindings;
      for (const [target, trait] of edits) {
        assert(changes[trait]?.trim());
        b[target].overrides = { [trait]: changes[trait] };
      }
      if (swap) {
        const people = b.map(({ figureId, ...person }) => person);
        c.draft.mapped.bindings = b.map(({ figureId }, i) => ({
          figureId,
          ...people[(i + 1) % n],
        }));
      }
      result.push({ index, name, contacts, command: Command.parse(c) });
    }
    add("control");
    add("swap", true);
    if (index % 3 === 0) {
      traits.forEach((trait, i) => add(trait, false, [[i % n, trait]]));
      if (n === 2) add("swap-hair", true, [[1, "hair"]]);
      else
        add("two-changes", false, [
          [0, "outfit"],
          [1, "hair"],
        ]);
    }
  }
  assert.equal(layouts.size, 6);
  assert(
    scenes.some((s) => s.command.draft.mapped.scene.origin.kind === "manual"),
  );
  return result;
}

export function gradeArm(arm, board, side, row) {
  const tolerance = 0.05 * Math.hypot(side, side);
  assert.equal(row.people.length, board.targets.length);
  assert(
    Number.isInteger(row.count) &&
      ["contact", "limbs", "anatomy", "clean", "background"].every(
        (k) => typeof row[k] === "boolean",
      ),
  );
  const scores = board.targets.map(({ figureId, points, visibility }, i) => {
    const person = row.people[i],
      b = arm.command.draft.mapped.bindings[i];
    assert.equal(figureId, b.figureId);
    assert.equal(person.points.length, 33);
    assert(
      typeof person.characterAssetId === "string" &&
        traits.every((t) => typeof person[t] === "string" && person[t].trim()),
    );
    const visible = points.flatMap((p, j) =>
      p && visibility[j] === "visible" ? [j] : [],
    );
    const hit = (j) => {
      const q = person.points[j],
        p = points[j];
      return (
        p !== null &&
        Array.isArray(q) &&
        q.length === 2 &&
        q.every((v) => Number.isFinite(v) && v >= 0 && v < side) &&
        Math.hypot(q[0] - p[0], q[1] - p[1]) <= tolerance
      );
    };
    const fraction = visible.length
      ? visible.filter(hit).length / visible.length
      : 0;
    const contact = arm.contacts.every(([person, j]) => person !== i || hit(j));
    const identity = person.characterAssetId === b.characterAssetId;
    const features = traits.every(
      (t) => person[t] === (b.overrides?.[t] ?? "preserved"),
    );
    return {
      identity,
      features,
      fraction,
      contact,
      pass: identity && features && fraction >= 0.9 && contact,
    };
  });
  return {
    scores,
    pass:
      scores.every((s) => s.pass) &&
      row.count === scores.length &&
      row.contactQuality === "natural" &&
      ["contact", "limbs", "anatomy", "clean", "background"].every(
        (k) => row[k] === true,
      ),
  };
}

export function directory(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
  const stat = lstatSync(dir);
  assert(
    stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077),
  );
}
export function pin(path, value) {
  if (existsSync(path)) assert.deepEqual(read(path), value);
  else write(path, value);
}
export function shuffle(values) {
  const a = [...values];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function openTrial(env, transport = fetch) {
  const { origin, data, file } = guard(env);
  assert.notEqual(
    new URL(origin).hostname.replace(/\.$/, ""),
    "genny.birb.homes",
  );
  const spec = read(file),
    cases = arms(spec);
  const samples = [];
  function check() {
    const memory = isolation(file, origin, data, (w) => {
      assert(
        w.textMasked === true &&
          w.generateVerified === true &&
          w.contained === true &&
          w.editReport === hash.parse(spec.editReport) &&
          w.revision === spec.revision,
      );
      assert(
        Number.isSafeInteger(w.endsAt) &&
          Number.isSafeInteger(spec.budgetMs) &&
          spec.budgetMs > 0 &&
          w.endsAt > Date.now() + spec.budgetMs,
      );
    });
    samples.push(memory);
  }
  async function request(path, body, key) {
    check();
    const headers = { origin };
    if (env.GENNY_COOKIE) headers.cookie = env.GENNY_COOKIE;
    if (body) headers["content-type"] = "application/json";
    if (key) headers["idempotency-key"] = key;
    const r = await transport(origin + "/api/v1/" + path, {
      headers,
      body,
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    check();
    assert(r.ok);
    return r;
  }
  const api = async (...args) => (await request(...args)).json();
  const image = async (path) =>
    Buffer.from(await (await request(path)).arrayBuffer());
  const profile = QualifiedProfile.parse(
    (await api("profiles")).find((p) => p.id === spec.profileId),
  );
  assert(
    profile.model === turbo &&
      profile.action === "edit" &&
      profile.count === 1 &&
      profile.available &&
      profile.revision === spec.revision &&
      profile.settings,
  );
  assert.deepEqual(profile.settings, spec.settings);
  return { origin, data, file, spec, cases, samples, api, image, profile };
}

export async function run(env, transport = fetch) {
  const session = await openTrial(env, transport);
  assert.equal(session.cases.length, 22);
  await runAssignments(session, session.cases, session.file + ".binding");
}

export async function runFrozenBatch(
  session,
  path,
  { payload, prompt },
  preparedHash,
  assertSnapshot,
) {
  const { spec, samples, api, image, profile } = session;
  samples.length = 0;
  const prior = existsSync(path) ? read(path) : undefined;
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
  if (prior) {
    assert.equal(prior.route, "batches");
    assert.equal(prior.body, JSON.stringify(payload));
  }
  const entry = await submit(path, () => ({ route: "batches", payload }), api);
  assert(active.items.every((j) => j.batchId === entry.id));
  const deadline = Date.now() + spec.budgetMs;
  const route = "batches/" + id.parse(entry.id);
  let batch;
  for (;;) {
    batch = Batch.parse(await api(route));
    const s = batch.snapshot,
      slot = batch.slots[0];
    assert(
      batch.id === entry.id &&
        batch.kind === payload.command.kind &&
        s.profileId === profile.id &&
        s.revision === profile.revision &&
        s.text === prompt &&
        slot.attempts.length === 1 &&
        slot.attempts[0].effectivePrompt === prompt,
    );
    assertSnapshot(batch);
    if (batch.status !== "active") break;
    assert(Date.now() < deadline);
    await wait(1000);
  }
  assert(
    batch.status === "complete" &&
      batch.slots[0].attempts[0].state === "succeeded",
  );
  const elapsedMs = Date.now() - entry.start;
  assert.equal(sha(await image(route + "/inputs/0/image")), preparedHash);
  const output = await image(
    "assets/" + id.parse(batch.slots[0].outputId) + "/image",
  );
  if (!existsSync(path + ".result"))
    write(path + ".result", {
      output: sha(output),
      elapsedMs,
      minAvailableKiB: Math.min(...samples),
      resumed: !!prior,
    });
  assert.equal(read(path + ".result").output, sha(output));
  return { output, snapshot: batch.snapshot };
}

export function gradingSheet(board) {
  return {
    targets: board.targets.map((t) => t.points),
    count: null,
    contact: null,
    contactQuality: null,
    anatomy: null,
    limbs: null,
    clean: null,
    background: null,
    people: board.targets.map(() => ({
      characterAssetId: null,
      face: null,
      hair: null,
      body: null,
      outfit: null,
      points: Array(33).fill(null),
    })),
  };
}

export async function runAssignments(session, cases, dir) {
  const { origin, data, file, spec, api, profile } = session;
  directory(dir);
  pin(dir + "/manifest", { origin, data, fixture: sha(readFileSync(file)) });
  pin(dir + "/profile", profile);
  const records = [];
  // Freeze every arm before admitting any generation, including on resume.
  for (const { command, contacts } of cases) {
    const p = Preview.parse(await api("preview", JSON.stringify(command)));
    assert(
      p.mapped &&
        p.revision === profile.revision &&
        p.effectivePrompts.length === 1 &&
        !p.directives.length,
    );
    const { png, ...board } = p.mapped,
      bytes = Buffer.from(png, "base64");
    assert(
      board.width === spec.source.width &&
        board.height === spec.source.height &&
        sha(bytes) === board.preparedHash &&
        bytes.length <= profile.maxBytes &&
        profile.maxBytes === spec.maxBytes,
    );
    for (const [i, j] of contacts)
      assert(board.targets[i].points[j], "Missing required contact endpoint");
    for (const target of board.targets)
      assert(
        target.visibility.filter(
          (s, k) =>
            s === "visible" &&
            [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].includes(k),
        ).length >= 6,
        "Fewer than six visible major landmarks",
      );
    records.push({
      payload: {
        command,
        digest: p.digest,
        directives: [],
        expectedRevision: p.revision,
      },
      board,
      prompt: p.effectivePrompts[0],
    });
  }
  for (const [i, arm] of cases.entries()) {
    const control =
      records[
        cases.findIndex((c) => c.index === arm.index && c.name === "control")
      ];
    const current = records[i];
    assert.deepEqual(current.board.targets, control.board.targets);
    assert.equal(current.board.geometryHash, control.board.geometryHash);
    const swapped = arm.name.startsWith("swap");
    assert.equal(
      current.board.preparedHash !== control.board.preparedHash,
      swapped,
    );
    assert.equal(
      current.prompt === control.prompt,
      arm.name === "control" || arm.name === "swap",
    );
  }
  pin(dir + "/freeze", records);
  if (spec.proofFreeze) {
    privateFixture(spec.proofFreeze);
    assert.deepEqual(read(spec.proofFreeze), records);
  }
  if (!existsSync(dir + "/order"))
    write(
      dir + "/order",
      shuffle(cases.map((_, i) => ({ i, token: randomUUID() }))),
    );
  const order = read(dir + "/order");
  assert.deepEqual(
    order.map((x) => x.i).sort((a, b) => a - b),
    cases.map((_, i) => i),
  );
  assert.equal(new Set(order.map((x) => id.parse(x.token))).size, cases.length);
  directory(dir + "/blind");
  for (const { i, token } of order) {
    const { payload, board } = records[i],
      path = dir + "/" + token;
    const { output } = await runFrozenBatch(
      session,
      path,
      records[i],
      board.preparedHash,
      ({ snapshot: s }) => {
        assert.equal(s.draft.model, turbo);
        assert.deepEqual(s.settings, spec.settings);
        assert.deepEqual(s.inputs, [board]);
        assert.deepEqual(s.draft.mapped, payload.command.draft.mapped);
      },
    );
    assert(
      output.readUInt32BE(16) === spec.settings.width &&
        output.readUInt32BE(20) === spec.settings.height,
    );
    const dst = dir + "/blind/" + token + ".png";
    if (existsSync(dst)) assert.equal(sha(readFileSync(dst)), sha(output));
    else writeFileSync(dst, output, { mode: 0o600, flag: "wx" });
    const sheet = dir + "/blind/" + token + ".json";
    if (!existsSync(sheet)) write(sheet, gradingSheet(board));
  }
}

export function score(file) {
  privateFixture(file);
  const spec = read(file),
    dir = file + ".binding",
    cases = arms(spec);
  assert.equal(read(dir + "/manifest").fixture, sha(readFileSync(file)));
  const records = read(dir + "/freeze"),
    order = read(dir + "/order");
  assert.deepEqual(
    order.map((x) => x.i).sort((a, b) => a - b),
    cases.map((_, i) => i),
  );
  assert.equal(new Set(order.map((x) => id.parse(x.token))).size, 22);
  const results = order.map(({ i, token }) => {
    const path = dir + "/blind/" + token,
      row = read(path + ".json"),
      result = read(dir + "/" + token + ".result");
    assert.equal(sha(readFileSync(path + ".png")), result.output);
    const { board, payload } = records[i];
    assert.deepEqual(payload.command, cases[i].command);
    assert.deepEqual(
      row.targets,
      board.targets.map((t) => t.points),
    );
    const { index, name } = cases[i];
    return {
      index,
      name,
      token,
      ...result,
      ...gradeArm(cases[i], board, spec.settings.width, row),
    };
  });
  write(dir + "/scores", results);
  assert(results.every((r) => r.pass));
}
if (import.meta.main)
  try {
    process.umask(0o077);
    if (process.argv[2] === "score") score(process.env.GENNY_ROLE_FIXTURES);
    else {
      assert.equal(process.argv.length, 2);
      await run(process.env);
    }
  } catch {
    console.error(
      "Binding trial stopped. Inspect private checkpoints, isolation and grading.",
    );
    process.exitCode = 1;
  }
