import assert from "node:assert/strict";
import { createHash, randomUUID, randomInt } from "node:crypto";
import { lstatSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import {
  JobDetail,
  JobSummary,
  Batch,
  Preview,
  SavedPrompt,
  imageUrl,
  id,
  roles,
} from "@genny/contracts";
import {
  privateFixture,
  validatePairs,
  isolation,
  guard,
  read,
  write,
  submit,
  validate,
  score,
} from "./benchmark/protocol.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

const prefix = "/api/v1/";
const active = ["queued", "dispatching", "running"];
export async function run(env, transport) {
  const { origin, data, file } = guard(env);
  const cases = read(file);
  validate(cases);
  validatePairs(cases);
  const dir = file + ".run";
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
  const stat = lstatSync(dir);
  assert(
    stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077),
  );
  const manifest = { origin, data, fixtures: digest(JSON.stringify(cases)) };
  const pin = dir + "/manifest.json";
  if (existsSync(pin)) assert.deepEqual(read(pin), manifest);
  else write(pin, manifest);
  const check = () => isolation(file, origin, data);
  async function request(route, body, key) {
    check();
    const headers = { origin };
    if (env.GENNY_COOKIE) headers.cookie = env.GENNY_COOKIE;
    if (body) headers["content-type"] = "application/json";
    if (key) headers["idempotency-key"] = key;
    const response = await transport(origin + prefix + route, {
      headers,
      body,
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    assert(response.ok);
    return response;
  }
  const api = async (...args) => (await request(...args)).json();
  const bytes = async (route) =>
    Buffer.from(await (await request(route)).arrayBuffer());
  async function checkQueue(batchId, taskId) {
    const page = await api("jobs?view=active");
    assert(page.cursor == null);
    const jobs = page.items.map((row) => JobSummary.parse(row));
    for (const job of jobs) {
      assert(
        job.kind === "generate"
          ? batchId && job.batchId === batchId
          : taskId && job.id === taskId,
      );
      assert(
        !job.cancelRequested &&
          (!job.waitReason ||
            jobs.some((other) => job.waitReason === "Waiting for " + other.id)),
      );
    }
  }
  const profiles = await api("profiles");
  for (const c of cases)
    for (const spec of [c.control, c.treatment]) {
      const p = profiles.find((p) => p.id === spec.profileId);
      assert(
        p?.available &&
          p.settings &&
          p.model === spec.command.draft.model &&
          p.count === spec.inputs.length &&
          p.revision === spec.revision,
      );
    }
  async function extract(c, path) {
    const { assetId, text } = c.review;
    const task = await submit(
      path + ".describe",
      async () => {
        await checkQueue();
        return {
          route: "assets/" + assetId + "/describe",
          payload: { role: c.role },
          beforeKiB: check(),
        };
      },
      api,
    );
    const route = "jobs/describe/" + task.id;
    let job;
    do {
      const available = check();
      if (task.elapsedMs === undefined) {
        task.minimumKiB = Math.min(
          task.minimumKiB ?? task.beforeKiB,
          available,
        );
      }
      write(path + ".describe", task);
      await checkQueue(undefined, task.id);
      job = JobDetail.parse(await api(route));
      assert(
        job.id === task.id &&
          job.assetId === assetId &&
          job.target === c.role &&
          !job.cancelRequested &&
          !job.waitReason,
      );
      if (!active.includes(job.state)) break;
      assert(Date.now() - task.start < 300000);
      await wait(1000);
    } while (true);
    assert(job.state === "succeeded" && job.generatedText?.trim());
    task.elapsedMs ??= Date.now() - task.start;
    task.corrected = job.generatedText !== text;
    task.generatedText = job.generatedText;
    task.allowanceGiB = Math.max(
      36,
      Math.ceil((task.beforeKiB - task.minimumKiB) / 1024 ** 2) + 4,
    );
    write(path + ".describe", task);
    if (!existsSync(path + ".approved")) {
      write(path + ".review", {
        id: task.id,
        generated: job.generatedText,
        text,
      });
      throw Error("Review required");
    }
    assert.deepEqual(read(path + ".approved"), {
      id: task.id,
      generated: job.generatedText,
      text,
    });
    const saved = await submit(
      path + ".save",
      () => {
        assert(!job.savedPromptId);
        return {
          route: route + "/review/save",
          payload: { revision: job.revision, name: c.key, text },
        };
      },
      api,
      true,
    );
    const prompt = SavedPrompt.parse(saved.result);
    assert(
      prompt.id === saved.id &&
        prompt.role === c.role &&
        prompt.sourceAssetId === assetId &&
        prompt.text === text &&
        !prompt.archived,
    );
    return prompt;
  }

  async function exercise(c, arm) {
    const path = dir + "/" + c.key + "." + arm;
    if (existsSync(path + ".result")) return read(path + ".result");
    const spec = c[arm];
    const command = structuredClone(spec.command);
    const draft = command.draft;
    draft.outfit ??= [];
    draft.object ??= [];
    let prompt;
    if (c.review && arm === "treatment") {
      prompt = await extract(c, path);
      if (c.role === "general") draft.freeText = prompt.text;
      else if (c.role === "style")
        draft.style = { name: prompt.name, text: prompt.text };
      else draft.savedPromptIds.push(prompt.id);
    }
    if (command.kind !== "refine") draft.directives = c.directions;
    const entry = await submit(
      path,
      async () => {
        await checkQueue();
        const preview = Preview.parse(
          await api("preview", JSON.stringify(command)),
        );
        assert.equal(preview.revision, spec.revision);
        assert.deepEqual(preview.directives, draft.directives ?? []);
        assert.equal(
          preview.effectivePrompts.length,
          command.kind === "refine" ? 1 : 4,
        );
        for (const phrase of spec.bindings)
          assert(preview.effectivePrompts.every((p) => p.includes(phrase)));
        return {
          route: "batches",
          payload: {
            command,
            directives: preview.directives,
            digest: preview.digest,
            expectedRevision: preview.revision,
          },
          prompts: preview.effectivePrompts,
        };
      },
      api,
    );
    let batch;
    do {
      await checkQueue(entry.id);
      batch = Batch.parse(await api("batches/" + entry.id));
      assert(batch.id === entry.id);
      if (batch.slots.some((s) => s.outputId) && entry.firstMs === undefined) {
        entry.firstMs = Date.now() - entry.start;
        write(path, entry);
      }
      if (batch.status !== "active") break;
      assert(Date.now() - entry.start < 7200000);
      await wait(1000);
    } while (true);
    const lastMs = Date.now() - entry.start;
    assert(
      batch.status === "complete" &&
        batch.kind === command.kind &&
        batch.parentOutputId === command.parentOutputId,
    );
    const s = batch.snapshot;
    assert(s.profileId === spec.profileId && s.revision === spec.revision);
    assert.deepEqual(s.directives, draft.directives ?? []);
    assert.deepEqual(s.draft, draft);
    assert.deepEqual(
      s.settings,
      profiles.find((p) => p.id === spec.profileId).settings,
    );
    assert.deepEqual(
      s.prompts.map((p) => p.id),
      draft.savedPromptIds,
    );
    if (prompt) {
      if (c.role === "general") assert.equal(s.draft.freeText, prompt.text);
      else if (c.role === "style") {
        assert.deepEqual(s.draft.style, {
          name: prompt.name,
          text: prompt.text,
        });
        assert.deepEqual(
          s.draft.savedPromptIds,
          spec.command.draft.savedPromptIds,
        );
        assert(
          !s.inputs.some(
            (i) => i.kind === "asset" && i.asset.id === c.review.assetId,
          ),
        );
      } else assert.deepEqual(s.prompts.at(-1), prompt);
      assert(s.text.includes(prompt.text));
    }
    for (const phrase of spec.bindings) assert(s.text.includes(phrase));
    assert.deepEqual(
      s.inputs.map((i) => i.kind === "asset" && i.asset.id),
      spec.inputs,
    );
    assert.deepEqual(
      s.inputs.map((i) => i.asset.role),
      [
        ...(command.parentOutputId ? ["output"] : []),
        ...roles.flatMap((role) => (draft[role] ?? []).map(() => role)),
      ],
    );
    if (command.parentOutputId)
      assert.equal(
        s.inputs[0].hash,
        digest(
          await bytes(imageUrl(command.parentOutputId).slice(prefix.length)),
        ),
      );
    let inputBytes = 0;
    for (const [i, input] of s.inputs.entries()) {
      const data = await bytes(
        "batches/" + batch.id + "/inputs/" + i + "/image",
      );
      assert.equal(digest(data), input.preparedHash);
      inputBytes += data.length;
    }
    const hashes = new Set(),
      tiles = [];
    for (const slot of batch.slots) {
      assert(
        slot.attempts.length === 1 &&
          slot.attempts[0].state === "succeeded" &&
          slot.attempts[0].effectivePrompt === entry.prompts[slot.index],
      );
      const outputId = id.parse(slot.outputId);
      const data = await bytes(imageUrl(outputId).slice(prefix.length));
      hashes.add(
        digest(
          await sharp(data)
            .toColourspace("srgb")
            .ensureAlpha()
            .raw()
            .toBuffer(),
        ),
      );
      const token = randomUUID();
      writeFileSync(dir + "/" + token + ".png", data, { mode: 0o600 });
      tiles.push({ token, outputId });
    }
    assert.equal(hashes.size, batch.slots.length);
    const result = {
      batch: entry.id,
      revision: s.revision,
      profile: s.profileId,
      settings: s.settings,
      inputCount: s.inputs.length,
      inputBytes,
      promptBytes: entry.prompts.map((p) => Buffer.byteLength(p)),
      firstMs: entry.firstMs,
      lastMs,
      status: batch.status,
      tiles,
    };
    write(path + ".result", result);
    return result;
  }
  const blind = [];
  for (const c of cases) {
    const control = await exercise(c, "control");
    const treatment = await exercise(c, "treatment");
    if (control.profile === treatment.profile)
      assert.deepEqual(control.settings, treatment.settings);
    const tokens = [...control.tiles, ...treatment.tiles].map((t) => t.token);
    for (let i = tokens.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [tokens[i], tokens[j]] = [tokens[j], tokens[i]];
    }
    blind.push({
      key: c.key,
      target: c.target,
      attributes: c.attributes,
      forbidden: c.forbidden,
      tiles: tokens.map((token) => ({
        token,
        first: null,
        second: null,
        identity: null,
        substitution: null,
        clothing: null,
        scene: null,
        markings: null,
        other: null,
      })),
    });
  }
  if (!existsSync(dir + "/blind.json")) write(dir + "/blind.json", blind);
}

export function grade(env) {
  const file = env.GENNY_ROLE_FIXTURES;
  privateFixture(file);
  const dir = file + ".run";
  assert.equal(
    read(dir + "/manifest.json").fixtures,
    digest(JSON.stringify(read(file))),
  );
  const cases = read(file);
  validate(cases);
  validatePairs(cases);
  const ratings = read(dir + "/blind.json");
  assert.equal(ratings.length, cases.length);
  const groups = new Map();
  for (const c of cases) {
    const group = c.role + "/" + c.representation;
    const pair = {};
    const rows = ratings.find((r) => r.key === c.key);
    assert(rows.ambiguous === false && rows.ownerReviewed === true);
    assert(["pass", "fail"].includes(rows.verdict));
    if (rows.verdict === "fail") process.exitCode = 1;
    assert.equal(
      new Set(rows.tiles.map((t) => t.token)).size,
      rows.tiles.length,
    );
    for (const arm of ["control", "treatment"]) {
      const result = read(dir + "/" + c.key + "." + arm + ".result");
      pair[arm] = result.tiles.map(({ token }) =>
        rows.tiles.find((r) => r.token === token),
      );
      assert(
        pair[arm].every(
          (r) =>
            r &&
            (c.identity
              ? typeof r.identity === "boolean"
              : r.identity === null),
        ),
      );
    }
    if (c.comparison) {
      write(dir + "/" + c.key + ".comparison.json", {
        comparison: c.comparison,
        pair,
        ownerVerdict: rows.verdict,
      });
      continue;
    }
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({ ...pair, verdict: rows.verdict });
  }
  const report = Array.from(groups, ([candidate, pairs]) => {
    const counts = score(pairs);
    return {
      candidate,
      ...counts,
      pass: counts.pass && pairs.every((p) => p.verdict === "pass"),
      ownerVerdicts: pairs.map((p) => p.verdict),
    };
  });
  write(dir + "/scores.json", report);
  if (report.some((r) => !r.pass)) process.exitCode = 1;
}

if (import.meta.main)
  try {
    process.umask(0o077);
    if (process.argv[2] === "score") {
      assert.equal(process.argv.length, 3);
      grade(process.env);
    } else {
      assert.equal(process.argv.length, 2);
      await run(process.env, fetch);
    }
  } catch (error) {
    console.error(
      error.message === "Review required"
        ? "Inspect private review before resuming."
        : "Benchmark stopped. Inspect private checkpoints and isolation before resuming.",
    );
    process.exitCode = 1;
  }
