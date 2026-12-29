import sharp from "sharp";
export type Color = [number, number, number];
export const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
export function pixel(rgb: Buffer, x: number, y: number): Color {
  const offset = (512 * y + x) * 3;
  return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
}
export function sample(rgb: Buffer, x: number, y: number): Color {
  const area: Color[] = [];
  for (let j = y - 5; j <= y + 5; j++)
    for (let i = x - 5; i <= x + 5; i++) area.push(pixel(rgb, i, j));
  return [0, 1, 2].map((c) => median(area.map((p) => p[c]))) as Color;
}
// Use an approximate upper-garment color as a second spatial cue on edits.
function clothingColor(r: number, g: number, b: number) {
  const high = Math.max(r, g, b),
    low = Math.min(r, g, b),
    delta = high - low;
  if (high < 45) return "black";
  if (delta < 26) return low > 192 ? "white" : "gray";
  const hue =
    (60 *
      ((high === r
        ? (g - b) / delta
        : high === g
          ? 2 + (b - r) / delta
          : 4 + (r - g) / delta) +
        6)) %
    360;
  if (hue < 15 || hue >= 345) return "red";
  if (hue < 44) return high < 165 ? "brown" : "orange";
  if (hue < 68) return "yellow";
  if (hue < 165) return "green";
  if (hue < 190) return "teal";
  if (hue < 260) return "blue";
  if (hue < 305) return "purple";
  return "pink";
}

// Frontal head-to-thigh reference. Shoulders are at 36% and waist at 80%.
export async function portraitSamples(source: Buffer) {
  const pixels = await sharp(source, { limitInputPixels: 25000000 })
    .resize(512, 512, { fit: "contain", background: "#dedbd4" })
    .flatten()
    .toColourspace("srgb")
    .raw()
    .toBuffer();

  const x = 256,
    y = 275;
  const swatch = pixel(pixels, x, y);
  // Paint the exact sleeve swatch. Both prompts use a neighborhood median
  // so a button or seam at the sampling point cannot change the garment name.
  return {
    pixels,
    shirt: "#" + Buffer.from(swatch).toString("hex"),
    sleeve: clothingColor(...sample(pixels, x, y)),
  };
}
