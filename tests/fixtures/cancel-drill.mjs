// Run only through tests/systemd.sh with the standalone fixture workers.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";

const [root, kind] = process.argv.slice(2);
const curl = [
  "-fsS",
  "--unix-socket",
  root + "/api.sock",
  "-H",
  "Origin: https://drill.test",
  "-H",
  "X-Genny-Owner: drill",
];
function api(path, body, key = randomUUID()) {
  const args = Array.isArray(body)
    ? body
    : body
      ? [
          "-H",
          "Content-Type: application/json",
          "-H",
          "Idempotency-Key: " + key,
          "-d",
          JSON.stringify(body),
        ]
      : [];
  return JSON.parse(
    execFileSync(
      "curl",
      [...curl, ...args, "http://localhost/api/v1/" + path],
      { stdio: ["ignore", "pipe", "pipe"] },
    ),
  );
}
async function until(fn) {
  const limit = Date.now() + 30000;
  while (Date.now() < limit) {
    const result = fn();
    if (result) return result;
    await wait(50);
  }
  throw Error("Drill timed out: " + fn);
}
const command = {
  kind: "grid",
  draft: {
    model: "qwen-image-21",
    freeText: "test",
    character: [],
    pose: [],
    scene: [],
    savedPromptIds: [],
  },
};
function grid() {
  const { digest, revision, directives } = api("preview", command);
  return api("batches", {
    command,
    digest,
    directives,
    expectedRevision: revision,
  });
}
const png = root + "/reference.png";
await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } })
  .png()
  .toFile(png);
const ref = api("assets", [
  "-F",
  "role=prompt-reference",
  "-F",
  "name=Test",
  "-F",
  "file=@" + png,
]);
const describe = () => api("assets/" + ref.id + "/describe", {});
const review = describe();
const readReview = () => api("jobs/describe/" + review.id).generatedText;
await until(readReview);
if (kind === "generate") writeFileSync(root + "/mode", "hold-second");
else writeFileSync(root + "/vision-mode", "detach");
const target = kind === "generate" ? grid() : describe();
await until(
  () => existsSync(root + "/held") && readFileSync(root + "/held", "utf8"),
);
const pid = Number(readFileSync(root + "/held", "utf8"));
assert(pid > 1 && existsSync("/proc/" + pid));
const later = grid();
const path =
  kind === "generate" ? "batches/" + target.id : "jobs/describe/" + target.id;
const before = api(path);
if (kind === "generate") {
  assert(before.slots[0].outputId);
  assert.equal(before.slots[1].attempts[0].state, "running");
} else assert.equal(before.state, "running");
writeFileSync(root + "/mode", "check-lock");
const start = Date.now(),
  key = randomUUID();
try {
  api(path + "/cancel", {}, key);
} catch (error) {
  // The service may exit after recording intent, before writing the response.
  if (![52, 56].includes(error.status)) throw error;
}
await until(() => !existsSync("/proc/" + pid));
const stop = Date.now();
const after = await until(() => {
  try {
    return api(path);
  } catch {
    return false;
  }
});
console.log({ stopMs: stop - start, reconnectMs: Date.now() - stop });
if (kind === "generate") {
  assert.equal(after.status, "partial");
  assert.equal(after.slots[0].outputId, before.slots[0].outputId);
  assert(
    after.slots.slice(1).every((s) => s.attempts[0].state === "cancelled"),
  );
} else assert.equal(after.state, "cancelled");
api(path + "/cancel", {}, key);
assert.equal(readReview(), "A gold boat");
await until(() => api("batches/" + later.id).status === "complete");
assert(existsSync(root + "/released") && !existsSync(root + "/overlap"));
