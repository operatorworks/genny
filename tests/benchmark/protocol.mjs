import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  openSync,
  closeSync,
  fsyncSync,
  writeFileSync,
  renameSync,
  readFileSync,
  existsSync,
  lstatSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  Command,
  roles,
  Directives,
  id,
  hash,
  PromptRole,
} from "@genny/contracts";

export function guard(env) {
  const {
    GENNY_ORIGIN: origin,
    GENNY_DATA: data,
    GENNY_ROLE_FIXTURES: file,
  } = env;
  assert(
    env.OP_SPARK_E2E === "1" &&
      origin &&
      env.GENNY_DISPOSABLE_ORIGIN === origin,
  );
  assert(new URL(origin).origin === origin && origin.startsWith("https://"));
  assert(data && isAbsolute(data) && resolve(data) === data && data !== "/");
  assert(
    env.GENNY_COOKIE?.trim() ||
      (env.GENNY_NETBIRD === "1" && /^[\w][\w.@-]+$/.test(env.GENNY_HOST)),
  );
  privateFixture(file);
  assert(relative(data, file).startsWith("../"));
  return { origin, data, file };
}

export function privateFixture(file) {
  assert(file && isAbsolute(file) && realpathSync(file) === file);
  for (const path of [file, dirname(file)]) {
    const s = lstatSync(path);
    assert(s.uid === process.getuid() && !(s.mode & 0o077));
    assert(path === file ? s.isFile() && s.nlink === 1 : s.isDirectory());
  }
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    assert(!existsSync(resolve(dir, ".git")));
    if (dirname(dir) === dir) break;
  }
}

export function read(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}
export function write(path, value) {
  const temp = path + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value, null, 2), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(temp, path);
  const fd = openSync(dirname(path), "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Checkpoint the serialized wire request separately from its acknowledgement.
export async function submit(path, prepare, post, retain = false) {
  let entry;
  if (existsSync(path)) entry = read(path);
  else {
    const { route, payload, ...metadata } = await prepare();
    entry = {
      ...metadata,
      route,
      body: JSON.stringify(payload),
      key: randomUUID(),
      start: Date.now(),
    };
    write(path, entry);
  }
  if (!entry.id) {
    const result = await post(entry.route, entry.body, entry.key);
    entry.id = id.parse(result.id);
    if (retain) entry.result = result;
    write(path, entry);
  }
  return entry;
}

export function validate(cases) {
  assert(Array.isArray(cases) && cases.length);
  const keys = new Set();
  for (const c of cases) {
    assert(typeof c.key === "string" && typeof c.representation === "string");
    assert(/^[a-z0-9-]{1,64}$/.test(c.key) && !keys.has(c.key));
    keys.add(c.key);
    for (const list of [c.attributes, c.forbidden])
      assert(
        list.length === 2 &&
          new Set(list).size === 2 &&
          list.every((x) => typeof x === "string" && x.trim()),
      );
    assert(typeof c.identity === "boolean");
    assert(/^[a-z0-9-]+$/.test(c.representation));
    assert(c.target?.trim() && c.role?.trim() && c.representation?.trim());
    if (c.role === "outfit" || c.role === "object")
      assert(c.review || c.treatment.command.draft[c.role]?.length === 1);
    assert.deepEqual(Directives.parse(c.directions), c.directions);
    for (const arm of ["control", "treatment"]) {
      const spec = c[arm];
      const cmd = Command.parse(spec.command);
      assert(cmd.draft && !cmd.draft.directives);
      assert.deepEqual(cmd, spec.command);
      assert(cmd.kind === "grid" || c.comparison);
      if (cmd.draft.character.length && cmd.draft.pose.length)
        assert(cmd.draft.poseMode);
      id.parse(spec.profileId);
      hash.parse(spec.revision);
      const ids = [
        cmd.parentOutputId,
        ...roles.flatMap((r) => cmd.draft[r] ?? []),
      ].filter(Boolean);
      assert.deepEqual(ids, spec.inputs);
      if (
        cmd.draft.character.length &&
        cmd.draft.pose.length &&
        cmd.draft.poseMode !== "photo"
      )
        hash.parse(spec.guideHash);
      assert(
        Array.isArray(spec.bindings) &&
          spec.bindings.every((x) => typeof x === "string" && x.trim()),
      );
      if (
        ids.length ||
        cmd.draft.savedPromptIds.length ||
        (c.review && arm === "treatment")
      )
        assert(spec.bindings.length);
    }
    if (c.review) {
      PromptRole.parse(c.role);
      id.parse(c.review.assetId);
      assert(
        c.review.text.trim() === c.review.text &&
          c.review.text.length &&
          c.review.text.length <= 2048,
      );
      assert(!c.treatment.inputs.includes(c.review.assetId));
      assert(!c.control.inputs.includes(c.review.assetId));
    }
    if (!c.comparison) {
      assert.equal(c.identity, !!c.treatment.command.draft.character.length);
      assert.deepEqual(withoutRole(c), c.control.command);

      if (c.role === "character") assert(c.identity);
      if (c.review && c.role === "general")
        assert.notEqual(c.review.text, c.control.command.draft.freeText);
    } else
      assert(
        ["profile", "combined", "turbo-parent", "intent"].includes(
          c.comparison,
        ),
      );
  }
}

export function validatePairs(cases) {
  const groups = new Map();
  for (const c of cases) {
    if (c.comparison) continue;
    const key = c.role + "/" + c.representation;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  for (const group of groups.values()) {
    assert.equal(group.length, 2);
    const [a, b] = group;
    assert(a.identity === b.identity);
    assert(Boolean(a.review) === Boolean(b.review));
    const subjects = group.map(
      (c) =>
        c.treatment.command.draft.character[0] ??
        c.review?.assetId ??
        c.treatment.command.draft[c.role][0],
    );
    assert.notEqual(subjects[0], subjects[1]);
    if (a.review && b.review)
      assert.notEqual(a.review.assetId, b.review.assetId);
    if (a.role === "outfit" || a.role === "object")
      assert(group.some((c) => c.exactDetail === true));
    if (!["character", "pose", "scene", "general"].includes(a.role))
      assert(group.some((c) => c.conflictingDonor === true && c.identity));
  }
}

function withoutRole(c) {
  const command = structuredClone(c.treatment.command);
  const draft = command.draft;
  if (c.review) {
    if (c.role === "general") draft.freeText = c.control.command.draft.freeText;
    else
      assert.deepEqual(
        draft.savedPromptIds,
        c.control.command.draft.savedPromptIds,
      );
  } else if (roles.includes(c.role)) {
    assert(draft[c.role]?.length);
    assert(!c.control.command.draft[c.role]?.length);
    if (c.control.command.draft[c.role]) draft[c.role] = [];
    else delete draft[c.role];
    if (!draft.character.length || !draft.pose.length) delete draft.poseMode;
  } else assert.fail("Missing extraction");
  return command;
}

export function score(pairs) {
  assert.equal(pairs.length, 2);
  const totals = {};
  for (const arm of ["control", "treatment"]) {
    const rows = pairs.flatMap((p) => {
      assert.equal(p[arm].length, 4);
      return p[arm];
    });
    for (const r of rows) {
      for (const k of [
        "first",
        "second",
        "substitution",
        "clothing",
        "scene",
        "markings",
        "other",
      ])
        assert.equal(typeof r[k], "boolean");
      assert(r.identity === null || typeof r.identity === "boolean");
    }
    const count = (fn) => rows.filter(fn).length;
    totals[arm] = {
      samples: rows.length,
      target: count((r) => r.first && r.second),
      identities: count((r) => r.identity === true),
      present: count((r) => r.identity !== null),
      substitutions: count((r) => r.substitution),
      secondary: count((r) => r.clothing || r.scene || r.markings || r.other),
    };
  }
  const { control: a, treatment: b } = totals;
  assert([0, 8].includes(b.present) && (!a.present || a.present === b.present));
  const pass =
    b.target >= 6 &&
    b.target >= a.target + 2 &&
    (!b.present || b.identities >= Math.max(7, a.identities - 1)) &&
    !b.substitutions &&
    b.secondary <= 1;
  return { ...totals, pass, ceiling: a.target > 6 };
}

export function isolation(file, origin, data, verify = () => {}) {
  const gate = read(file + ".window");
  verify(gate);
  assert(
    gate.origin === origin &&
      gate.data === data &&
      gate.exclusive === true &&
      gate.gpuLease === true &&
      gate.localExtraction === true &&
      gate.workerPinned === true &&
      gate.baseCounts === true &&
      gate.reserveGiB === 35 &&
      gate.memoryGuard === false,
  );
  assert(
    Number.isSafeInteger(gate.sampledAt) &&
      gate.sampledAt <= Date.now() &&
      Date.now() - gate.sampledAt < 15000 &&
      Number.isSafeInteger(gate.memAvailableKiB) &&
      gate.memAvailableKiB >= 35 * 1024 ** 2,
  );
  return gate.memAvailableKiB;
}
