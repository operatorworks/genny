import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import { base, turbo, imageUrl, Batch } from "@genny/contracts";
const {
  GENNY_ORIGIN: origin,
  GENNY_COOKIE: cookie,
  GENNY_DATA: root,
  GENNY_HOST: host,
} = process.env;
assert(
  process.env.OP_SPARK_E2E === "1" &&
    origin &&
    new URL(origin).origin === origin &&
    origin.startsWith("https://") &&
    (cookie || process.env.GENNY_NETBIRD === "1") &&
    root?.startsWith("/"),
);
if (host) {
  assert(/^[a-zA-Z0-9][a-zA-Z0-9.@_-]+$/.test(host));
  assert(/^\/[a-zA-Z0-9_./-]+$/.test(root));
}
const prefix = "/api/v1/";
async function request(path, data, key) {
  const headers = { origin };
  if (cookie) headers.cookie = cookie;
  if (data) headers["content-type"] = "application/json";
  if (key) headers["idempotency-key"] = key;
  const response = await fetch(origin + path, {
    headers,
    redirect: "error",
    method: data ? "POST" : "GET",
    body: JSON.stringify(data),
  });
  assert(response.ok, "Unexpected status " + response.status);
  return response;
}
const api = async (path, data, key) =>
  (await request(prefix + path, data, key)).json();
const profiles = await api("profiles");
const inputs = JSON.parse(process.env.GENNY_FIXTURES);
const roles = ["character", "scene", "outfit", "object"];
for (const role of roles)
  assert(
    inputs[role]?.length ===
      { character: 4, scene: 3, outfit: 1, object: 1 }[role],
  );
const empty = {
  character: [],

  scene: [],
  freeText: "A quiet afternoon in late summer",
  savedPromptIds: [],
  model: base,
};
function sampleStorage() {
  for (let i = 0; i < 3; i++) {
    try {
      const size = parseInt(
        execFileSync(
          host ? "ssh" : "du",
          host
            ? [
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=5",
                host,
                "du",
                "-sk",
                root,
              ]
            : ["-sk", root],
          {
            timeout: 10000,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          },
        ),
      );
      if (Number.isFinite(size)) return size;
    } catch {
      /* A settled job may disappear mid-walk. */
    }
  }
  console.warn("Storage sample unavailable");
  return 0;
}
async function exercise(command) {
  const { directives, digest, revision } = await api("preview", command);
  const start = Date.now();
  let batch = Batch.parse(
    await api(
      "batches",
      { command, directives, digest, expectedRevision: revision },
      randomUUID(),
    ),
  );
  let first,
    peakKiB = sampleStorage();
  console.log("Tracking", command.kind, batch.id);
  let sampledAt = Date.now();
  while (batch.status === "active") {
    assert(
      Date.now() - start < 7200000,
      "Timed out, inspect existing batch before continuing",
    );
    if (Date.now() - sampledAt > 10000) {
      peakKiB = Math.max(peakKiB, sampleStorage());
      sampledAt = Date.now();
    }
    if (batch.slots.some((s) => s.outputId)) first ??= Date.now() - start;
    await wait(1000);
    try {
      batch = Batch.parse(await api("batches/" + batch.id));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      console.warn("History read interrupted, polling the existing batch");
      await wait(5000);
    }
  }
  assert.equal(batch.status, "complete");
  assert.equal(batch.snapshot.revision, revision);
  if (command.parentOutputId) {
    assert.equal(batch.parentOutputId, command.parentOutputId);
    const parent = await (
      await request(imageUrl(command.parentOutputId))
    ).arrayBuffer();
    assert.equal(
      batch.snapshot.inputs[0].hash,
      createHash("sha256").update(Buffer.from(parent)).digest("hex"),
    );
  }
  const elapsed = Date.now() - start;
  const hashes = new Set();
  for (const slot of batch.slots) {
    const data = Buffer.from(
      await (await request(imageUrl(slot.outputId))).arrayBuffer(),
    );
    hashes.add(
      createHash("sha256")
        .update(
          await sharp(data)
            .toColourspace("srgb")
            .ensureAlpha()
            .raw()
            .toBuffer(),
        )
        .digest("hex"),
    );
  }
  console.log({
    batch: batch.id,
    revision,
    firstMs: first ?? elapsed,
    lastMs: elapsed,
    peakKiB,
    distinct: hashes.size,
  });
  assert.equal(hashes.size, batch.slots.length);
  assert(peakKiB > 0, "Storage measurement unavailable");
  return batch;
}
const grid = (draft) => exercise({ kind: "grid", draft });
if (process.env.GENNY_TURBO === "1") {
  const enabled = profiles.filter((p) => p.model === turbo && p.available);
  assert(enabled.length);
  for (const p of enabled)
    await grid({
      ...empty,
      model: turbo,
      character: p.count ? [inputs.character[0]] : [],
    });
} else {
  for (let count = 0; count <= 10; count++)
    assert(
      profiles.some(
        (p) => p.model === base && p.available && p.count === count,
      ),
    );
  await grid(empty);
  for (const r of roles)
    await grid({ ...empty, [r]: [inputs[r][0]], freeText: "" });
  const mix = await grid({
    ...empty,
    ...Object.fromEntries(roles.map((r) => [r, [inputs[r][0]]])),
  });
  await exercise({ kind: "reroll", batchId: mix.id });
  const draft = { ...empty, ...inputs };
  const full = await grid(draft);
  const v = await exercise({
    kind: "vary",
    draft,
    parentOutputId: full.slots[1].outputId,
  });
  await exercise({
    kind: "refine",
    draft,
    parentOutputId: v.slots[0].outputId,
    instruction: "Make the light cooler.",
  });
}
