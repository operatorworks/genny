import { randomUUID } from "node:crypto";
import { open, link, unlink } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { name, type Asset } from "@genny/contracts";
import { digest, Problem } from "./common.js";
import type { Store } from "./store.js";

const maxPixels = 25_000_000;
let decoding = 0;

function invalid(): never {
  throw new Problem(
    422,
    "invalid_image",
    "Choose a valid still JPEG, PNG or WebP image.",
  );
}

// libvips can silently expose only the first frame of animated PNGs.
function isAnimatedPng(bytes: Buffer) {
  for (
    let pos = 8;
    pos + 12 <= bytes.length;
    pos += 12 + bytes.readUInt32BE(pos)
  ) {
    if (bytes.toString("latin1", pos + 4, pos + 8) === "acTL") return true;
  }
  return false;
}

async function normalize(bytes: Buffer) {
  if (bytes.length > 20 * 1024 * 1024)
    throw new Problem(413, "file_size", "Use a file up to 20 MiB.");
  // Keep unsupported file types out of the metadata decoders too.
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.toString("hex", 0, 8) === "89504e470d0a1a0a";
  const webp =
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP";
  if (!jpeg && !png && !webp) invalid();
  if (decoding >= 2)
    throw new Problem(
      503,
      "decoder_busy",
      "Please wait for earlier uploads to finish.",
    );
  decoding++;
  try {
    const image = sharp(bytes, {
      limitInputPixels: maxPixels,
      failOn: "warning",
    });
    const { format, pages } = await image.metadata();
    if (
      !["jpeg", "png", "webp"].includes(format) ||
      (pages ?? 1) !== 1 ||
      (format === "png" && isAnimatedPng(bytes))
    )
      invalid();
    return await image.autoOrient().toColourspace("srgb").png().toBuffer();
  } catch (err) {
    if (err instanceof Error && /pixel limit/i.test(err.message)) {
      throw new Problem(
        413,
        "pixel_limit",
        "Use an image up to 25 megapixels.",
      );
    }
    invalid();
  } finally {
    decoding--;
  }
}

// Callers provide decoded, validated PNG data. Publish before linking any DB row.
// A crash can leave an orphan file, never a committed pointer to a partial file.
export async function publish(store: Store, bytes: Buffer) {
  const hash = digest(bytes);
  const target = join(store.blobs, hash + ".png");
  const temp = join(store.blobs, randomUUID() + ".tmp");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await link(temp, target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      store.read(hash);
    }
  } finally {
    await unlink(temp);
  }
  const dir = await open(store.blobs, "r");
  try {
    await dir.sync();
  } finally {
    await dir.close();
  }
  return () => {
    store.db
      .prepare(
        "INSERT INTO blobs(hash,width,height,bytes) VALUES(?,?,?,?) ON CONFLICT(hash) DO NOTHING",
      )
      .run(hash, width, height, bytes.length);
  };
}

export function insertAsset(
  store: Store,
  hash: string,
  label: string,
  role: Asset["role"],
  source: string | null = null,
) {
  const id = randomUUID();
  store.db
    .prepare(
      "INSERT INTO assets(id,blob,name,role,source_asset) VALUES(?,?,?,?,?)",
    )
    .run(id, hash, name.parse(label), role, source);
  return store.input(id).asset;
}

export async function saveAsset(
  store: Store,
  bytes: Buffer,
  label: string,
  role: Asset["role"],
  tags?: string[],
) {
  const png = await normalize(bytes);
  const register = await publish(store, png);
  const hash = digest(png);
  return store.tx(() => {
    register();
    const asset = insertAsset(store, hash, label, role);
    return tags ? store.replaceTags(asset.id, tags) : asset;
  });
}
