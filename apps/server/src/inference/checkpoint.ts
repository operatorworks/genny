import { createHash } from "node:crypto";
import {
  createReadStream,
  lstatSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { hash } from "@genny/contracts";
import { digest } from "../common.js";

export const script = fileURLToPath(
  new URL("../../../../deploy/describe.py", import.meta.url),
);
const manifest = z
  .array(
    z.strictObject({
      path: z.string().min(1),
      size: z.int().positive(),
      sha256: hash,
    }),
  )
  .min(1)
  .max(1024);

function identity(file: string) {
  const stat = lstatSync(file, { bigint: true });
  if (!stat.isFile()) throw Error();
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs].join(":");
}

// Inventory the whole read-only directory. Even an extra config or template
// can change which files Transformers selects.
function inventory(root: string) {
  if (!lstatSync(root).isDirectory()) throw Error();
  const files = new Map<string, string>();
  function visit(prefix: string) {
    for (const entry of readdirSync(join(root, prefix), {
      withFileTypes: true,
    })) {
      const relative = prefix + entry.name;
      if (entry.isDirectory()) visit(relative + "/");
      else files.set(relative, identity(join(root, relative)));
    }
  }
  visit("");
  return files;
}

export async function verifyCheckpoint(root: string, pin: string) {
  const before = inventory(root),
    runner = identity(script);
  const path = join(root, "manifest.json");
  if (lstatSync(path).size > 1 << 20) throw Error();
  const raw = readFileSync(path);
  if (digest(raw) !== pin) throw Error();
  const files = manifest.parse(JSON.parse(raw.toString()));
  const remaining = new Set(before.keys());
  remaining.delete("manifest.json");
  for (const required of [
    "config.json",
    "tokenizer.json",
    "chat_template.jinja",
    "preprocessor_config.json",
    "model.safetensors.index.json",
    "model-00001-of-00002.safetensors",
    "model-00002-of-00002.safetensors",
  ])
    if (!remaining.has(required)) throw Error();
  for (const file of files) {
    if (!remaining.delete(file.path)) throw Error();
    const absolute = join(root, file.path);
    if (lstatSync(absolute).size !== file.size) throw Error();
    const sha = createHash("sha256");
    for await (const chunk of createReadStream(absolute)) sha.update(chunk);
    if (sha.digest("hex") !== file.sha256) throw Error();
  }
  if (remaining.size) throw Error();
  const revision = digest({
    manifest: pin,
    script: digest(readFileSync(script)),
    wire: 1,
  });
  function assertCurrent() {
    const now = inventory(root);
    if (identity(script) !== runner || before.size !== now.size) throw Error();
    for (const [name, value] of before)
      if (now.get(name) !== value) throw Error();
  }
  assertCurrent();
  return { revision, assertCurrent };
}
