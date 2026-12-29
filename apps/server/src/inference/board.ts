import sharp from "sharp";
import { bones, type Board, type PoseScene } from "@genny/contracts";
import { digest, Problem } from "../common.js";

const palette = { A: "#ff7858", B: "#40d0ff", C: "#cefa56" };
const glyph = {
  A: "M1 10 L5 0 L9 10 M3 6H7",
  B: "M1 0V10H6 Q11 8 6 5 Q11 2 6 0Z M1 5H6",
  C: "M9 2 C0 -5 0 15 9 8",
};
const background = "#25262a";
export async function renderBoard(
  scene: PoseScene,
  photo: (id: string) => Buffer,
  { width, height }: { width: number; height: number },
  side: number,
) {
  const left = Math.floor(width * 0.75),
    size = Math.min(left, height),
    n = scene.figures.length;
  if (width * height > 25000000 || width - left < 24 || height / n < 24)
    throw new Problem(
      422,
      "board_size",
      "Review the qualified frame dimensions.",
    );
  const guide = {
    left: Math.round((left - size) / 2),
    top: Math.round((height - size) / 2),
    width: size,
    height: size,
  };
  const k = size / side,
    scale = side / Math.max(scene.width, scene.height),
    offsetX = (side - scale * scene.width) / 2,
    offsetY = (side - scale * scene.height) / 2;
  const cells: Board["cells"] = [],
    targets: Board["targets"] = [],
    layers: import("sharp").OverlayOptions[] = [];
  const unit = Math.max(1, Math.round(size / 180));
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '"><defs><clipPath id="g"><rect x="' +
    guide.left +
    '" y="' +
    guide.top +
    '" width="' +
    size +
    '" height="' +
    size +
    '"/></clipPath></defs>';
  function badge(letter: keyof typeof glyph, x: number, y: number) {
    return `<g transform="translate(${x} ${y})"><rect width="16" height="16" fill="${palette[letter]}"/><path transform="translate(3 3)" d="${glyph[letter]}" stroke="black" stroke-width="2" fill="none"/></g>`;
  }
  for (const [i, f] of scene.figures.entries()) {
    const top = Math.round((i * height) / n),
      h = Math.round(((i + 1) * height) / n) - top,
      w = width - left;
    cells.push({ left, top, width: w, height: h });
    const input = await sharp(photo(f.id), { limitInputPixels: 25000000 })
      .flatten({ background })
      .resize(w - 6, h - 6, { fit: "contain", background })
      .png()
      .toBuffer();
    layers.push({ input, left: left + 3, top: top + 3 });
    svg +=
      `<rect x="${left + 1}" y="${top + 1}" width="${w - 2}" height="${h - 2}" fill="none" stroke="${palette[f.label]}" stroke-width="2"/>` +
      badge(f.label, left + 2, top + 2);
    targets.push({
      figureId: f.id,
      points: f.joints.map((p) =>
        p?.visible
          ? [
              offsetX + p.x * scale * scene.width,
              offsetY + p.y * scale * scene.height,
            ]
          : null,
      ),
    });
  }
  svg += '<g clip-path="url(#g)">';
  for (const id of scene.order) {
    const { label } = scene.figures.find((f) => f.id === id)!;
    const points = targets
      .find((t) => t.figureId === id)!
      .points.map(
        (p) =>
          p && [
            Math.round(guide.left + p[0] * k),
            Math.round(guide.top + p[1] * k),
          ],
      );
    svg += `<g stroke="${palette[label]}" fill="${palette[label]}" stroke-width="${unit}">`;
    for (const [a, b] of bones) {
      const p = points[a],
        q = points[b];
      if (p && q)
        svg += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`;
    }
    for (const p of points)
      if (p) svg += `<circle cx="${p[0]}" cy="${p[1]}" r="${unit}"/>`;
    svg +=
      "</g>" + badge(label, ...anchor(points[11]!, points[12]!, guide, size));
  }
  layers.push({ input: Buffer.from(svg + "</g></svg>"), left: 0, top: 0 });
  const bytes = await sharp({
    create: { width, height, channels: 3, background },
  })
    .composite(layers)
    .png()
    .toBuffer();
  const rgb = await sharp(bytes).removeAlpha().png().toBuffer();
  const board: Board = {
    kind: "board",
    renderer: "board-v1",
    geometryHash: digest(scene),
    preparedHash: digest(rgb),
    width,
    height,
    guide,
    scale,
    offsetX,
    offsetY,
    k,
    cells,
    targets,
  };
  return { board, bytes: rgb };
}
function anchor(
  a: number[],
  b: number[],
  guide: { left: number; top: number },
  size: number,
): [number, number] {
  const clamp = (v: number, start: number) =>
    Math.min(start + size - 16, Math.max(start, Math.round(v)));
  return [
    clamp((a[0] + b[0]) / 2 - 8, guide.left),
    clamp((a[1] + b[1]) / 2, guide.top),
  ];
}
