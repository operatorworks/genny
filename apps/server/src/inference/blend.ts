import sharp from "sharp";
import assert from "node:assert/strict";

// Locations are measured on the actual first pass.
// All coordinates refer to the parent raster, including the feather width.
function neutral(rgb: Buffer, offset: number) {
  const [r, g, b] = [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
  return Math.min(r, g, b) > 100 && Math.max(r, g, b) - Math.min(r, g, b) < 24;
}

type Patch = {
  bytes: Buffer;
  left: number;
  top: number;
  size: number;
  radius: number;
  feather: number;
  protectBackdrop?: boolean;
};
export async function blendDetails(parent: Buffer, patches: Patch[]) {
  const decode = (bytes: Buffer) =>
    sharp(bytes, { limitInputPixels: 512 * 512 })
      .removeAlpha()
      .toColourspace("srgb");
  const { data, info } = await decode(parent)
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert(info.width === 512 && info.height === 512 && info.channels === 3);
  const used = new Uint8Array(512 * 512);
  for (const {
    bytes,
    left,
    top,
    size,
    radius,
    feather,
    protectBackdrop = false,
  } of patches) {
    assert([left, top, size, radius, feather].every(Number.isInteger));
    assert(
      size >= 48 &&
        size <= 256 &&
        size % 2 === 0 &&
        left >= 0 &&
        top >= 0 &&
        left + size <= 512 &&
        top + size <= 512,
    );
    assert(radius <= size / 2 && radius > feather && feather > 0);
    const image = decode(bytes);
    const meta = await image.metadata();
    assert(meta.width === 512 && meta.height === 512);
    const detail = await image.resize(size, size).raw().toBuffer();
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
        if (d >= radius) continue;
        const target = (y + top) * 512 + x + left;
        assert(!used[target], "overlapping detail masks");
        used[target] = 1;
        const start = (y * size + x) * 3;
        if (protectBackdrop) {
          // Keep the neutral studio wall where both passes see it. A hand
          // moving into or out of the background must still replace pixels.
          if (neutral(data, target * 3) && neutral(detail, start)) continue;
        }
        const u = Math.min(1, (radius - d) / feather);
        const weight = u * u * (3 - 2 * u);
        for (let c = 0; c < 3; c++) {
          const j = target * 3 + c;
          data[j] = Math.round(
            data[j] * (1 - weight) + detail[start + c] * weight,
          );
        }
      }
  }
  return sharp(data, { raw: { width: 512, height: 512, channels: 3 } })
    .png()
    .toBuffer();
}
