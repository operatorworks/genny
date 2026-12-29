import sharp from "sharp";
import { type Board, type PoseScene } from "@genny/contracts";
import { digest, Problem } from "../common.js";
type Point = [number, number];
const midpoint = (a: Point, b: Point): Point => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Use an approximate upper-garment color as a second spatial cue on edits.
export function clothingColor(r: number, g: number, b: number) {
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

// Experimental input format: frontal head-to-thigh studio portraits, centered,
// shoulders at 36% and waist at 80% of the reference height.
async function figure(
  source: Buffer,
  points: (Point | null)[],
  index: number,
  neighbors: Point[],
) {
  const pixels = await sharp(source, { limitInputPixels: 25000000 })
    .resize(512, 512, { fit: "contain", background: "#dedbd4" })
    .flatten()
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  const color = (x: number, y: number) =>
    "#" +
    pixels.subarray((512 * y + x) * 3, (512 * y + x) * 3 + 3).toString("hex");
  const shirt = color(256, 275),
    pants = color(223, 491);
  // Estimate build from the outer sleeves against the plain studio wall.
  function edge(y: number, start: number, step: number) {
    const offset = 3 * (512 * y + start);
    for (let d = 8; d < 244; d++) {
      const pos = offset + d * step * 3;
      if (
        Math.hypot(
          ...[0, 1, 2].map((i) => pixels[pos + i] - pixels[offset + i]),
        ) > 88
      )
        return d;
    }
    return 140;
  }
  function span(y: number) {
    return 512 - edge(y, 0, 1) - edge(y, 511, -1);
  }
  const build = Math.max(
    0.88,
    Math.min(1.48, (span(230) + span(260) + span(290)) / 648),
  );
  const image = await sharp(pixels, {
    raw: { width: 512, height: 512, channels: 3 },
  })
    .png()
    .toBuffer();
  const shoulders = midpoint(points[11]!, points[12]!),
    hips = midpoint(points[23]!, points[24]!);
  const [x, y] = shoulders,
    h = distance(shoulders, hips),
    w = distance(points[11]!, points[12]!);
  if (h < 4 || w < 4)
    throw new Problem(422, "torso", "Separate the shoulders and hips.");
  const radius = w * 0.199 * Math.sqrt(build);
  let legs = "",
    arms = "";
  function limb(
    a: number,
    b: number,
    r: number,
    t: number,
    c: string,
    to = points[b],
  ) {
    const from = points[a];
    if (!from || !to) return "";
    const angle =
      (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
    const d = distance(from, to);
    return `<g transform="translate(${from}) rotate(${angle})" fill="${c}"><circle r="${r}"/><path d="M0 -${r} L${d} -${t} V${t} L0 ${r}Z"/><circle cx="${d}" r="${t}"/></g>`;
  }
  // Join both thighs through the pelvis, below the shirt hem. The
  // inseam begins below the joint centers, even on wide stances.
  const half = w * 0.57 * (0.35 + 0.65 * build);
  const [cx, cy] = hips;
  const kneeRadius = radius * 1.17;
  for (const i of [0, 1]) {
    const knee = points[25 + i];
    if (knee) {
      const side = i ? -1 : 1;
      const outer = cx + side * half;
      const r = side * kneeRadius;
      const [kx, ky] = knee;
      const bend = Math.min(w * 0.44, Math.max(0, (ky - cy) * 0.49));
      legs += `<path fill="${pants}" d="M${cx - side} ${cy - w * 0.34} L${cx + side * half * 0.92} ${cy - w * 0.34} C${outer} ${cy - w * 0.1} ${outer} ${cy + bend} ${kx + r} ${ky} H${kx - r} Q${cx + side * w * 0.06} ${cy + bend} ${cx - side} ${cy + bend * 0.72}Z"/>`;
    }
    legs += limb(25 + i, 27 + i, kneeRadius, radius * 0.82, pants);
    const ankle = points[27 + i];
    if (ankle)
      legs += `<ellipse cx="${ankle[0]}" cy="${ankle[1] + radius * 0.65}" rx="${radius}" ry="${radius * 0.7}" fill="#342f2c"/>`;
    const wrist = points[15 + i],
      elbow = points[13 + i];
    const clasp = wrist && neighbors.some((q) => distance(wrist, q) < radius);
    const angle =
      wrist && elbow
        ? Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0])
        : Math.PI / 2;
    const reach = clasp ? w * 0.17 : 0;
    const cuff: Point | null = wrist
      ? [wrist[0] - Math.cos(angle) * reach, wrist[1] - Math.sin(angle) * reach]
      : null;
    arms +=
      limb(11 + i, 13 + i, radius, radius * 0.85, shirt) +
      limb(13 + i, 15 + i, radius * 0.85, radius * 0.56, shirt, cuff);
    if (cuff && wrist && clasp) {
      // Shade the overlapping palms without imposing drawn finger outlines.
      const skin = color(256, 85);
      const palm = "palm" + index + "-" + i;
      arms += `<g transform="translate(${cuff}) rotate(${(angle * 180) / Math.PI}) scale(${w / 72})"><radialGradient id="${palm}" cx=".42" cy=".33" r=".7"><stop stop-color="${skin}"/><stop offset="1" stop-color="${color(256, 120)}"/></radialGradient><path fill="url(#${palm})" d="M-4 -6 Q5 -6 11 -10 Q24 -11 22 0 Q21 12 10 10 L-4 6Z"/></g>`;
    } else if (cuff) {
      const inset =
        (edge(443, i ? 0 : 511, i ? 1 : -1) +
          edge(457, i ? 0 : 511, i ? 1 : -1)) /
          2 +
        16;
      const center = i ? inset : 511 - inset;
      const clip = "wrist" + index + "-" + i;
      const wristScale = w / 174;
      arms += `<g transform="translate(${cuff}) rotate(${(angle * 180) / Math.PI - 90}) scale(${wristScale} ${wristScale})"><clipPath id="${clip}"><path d="M-14 -6 Q-19 24 -12 49 Q-5 65 10 56 Q19 41 13 -6Z"/></clipPath><g clip-path="url(#${clip})"><use xlink:href="#p${index}" x="-${center}" y="-435"/></g></g>`;
    }
  }
  const nose = points[0] ?? [x, y - 0.39 * h];
  const torsoWidth = Math.min(110, Math.max(68, span(290) * 0.34));
  const sx = (w * build * 0.56) / torsoWidth,
    sy = h / 235;
  const headScale = Math.min(w / 135, (y - nose[1]) / 88);
  const photo = `<image id="p${index}" width="512" height="512" xlink:href="data:image/png;base64,${image.toString("base64")}"/>`;
  const torsoAngle = (Math.atan2(x - hips[0], hips[1] - y) * 180) / Math.PI;
  const torso = `<g transform="translate(${x} ${y}) rotate(${torsoAngle}) scale(${sx} ${sy}) translate(-256 -186)"><clipPath id="body${index}"><path d="M${256 - torsoWidth} 163 Q256 115 ${256 + torsoWidth} 163 Q${256 + torsoWidth * 1.1} 351 ${256 + torsoWidth * 0.94} 476 Q256 492 ${256 - torsoWidth * 0.94} 476 Q${256 - torsoWidth * 1.1} 351 ${256 - torsoWidth} 163Z"/></clipPath><use xlink:href="#p${index}" clip-path="url(#body${index})"/></g>`;
  const head =
    headScale > 0
      ? `<g transform="translate(${nose}) scale(${headScale}) translate(-256 -92)"><clipPath id="face${index}"><ellipse cx="256" cy="101" rx="77" ry="100"/></clipPath><use xlink:href="#p${index}" clip-path="url(#face${index})"/></g>`
      : "";
  const swatch = (275 * 512 + 256) * 3;
  return {
    svg: `<defs>${photo}</defs>${legs}${torso}${arms}${head}`,
    color: clothingColor(
      pixels[swatch],
      pixels[swatch + 1],
      pixels[swatch + 2],
    ),
  };
}
export async function renderBoard(
  scene: PoseScene,
  photo: (id: string) => Buffer,
  { width, height }: { width: number; height: number },
  side: number,
) {
  if (width !== height || width * height > 25000000)
    throw new Problem(
      422,
      "board_size",
      "Choose a qualified square edit frame.",
    );
  const guide = { left: 0, top: 0, width, height },
    k = width / side,
    scale = side / Math.max(scene.width, scene.height),
    offsetX = (side - scale * scene.width) / 2,
    offsetY = (side - scale * scene.height) / 2;
  const targets: Board["targets"] = scene.figures.map((f) => ({
    figureId: f.id,
    points: f.joints.map((p) =>
      p?.visible
        ? [
            offsetX + p.x * scale * scene.width,
            offsetY + p.y * scale * scene.height,
          ]
        : null,
    ),
  }));
  const cells = targets.map(({ points }) => {
    const visible = points.filter((p) => p !== null);
    const xs = visible.map((p) => p[0] * k),
      ys = visible.map((p) => p[1] * k);
    const left = Math.floor(Math.min(...xs)),
      top = Math.floor(Math.min(...ys));
    return {
      left,
      top,
      width: Math.max(1, Math.ceil(Math.max(...xs)) - left),
      height: Math.max(1, Math.ceil(Math.max(...ys)) - top),
    };
  });
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${side} ${side}"><rect width="100%" height="100%" fill="#dad7d0"/>`;
  if (scene.seat) {
    const { left, right, top, floor } = scene.seat;
    const x = offsetX + left * scale * scene.width,
      y = offsetY + top * scale * scene.height;
    const w = (right - left) * scale * scene.width,
      h = (floor - top) * scale * scene.height;
    const thickness = Math.min(w * 0.12, h * 0.12);
    svg += `<g transform="translate(${x} ${y})" fill="#775435"><rect x="${w * 0.08}" y="0" width="${thickness}" height="${h}"/><rect x="${w * 0.92 - thickness}" y="0" width="${thickness}" height="${h}"/><rect width="${w}" height="${thickness}" fill="#aa7849"/><rect width="${w}" height="${thickness * 0.3}" fill="#cfab7c"/></g>`;
  }
  const colors = new Map<string, string>();
  for (const [i, id] of scene.order.entries()) {
    const target = targets.find((t) => t.figureId === id)!;
    const neighbors = targets
      .filter((t) => t !== target)
      .flatMap((t) => t.points.slice(15, 17))
      .filter((p) => p !== null);
    const part = await figure(photo(id), target.points, i, neighbors);
    svg += part.svg;
    colors.set(id, part.color);
  }
  if (scene.foreground) {
    const { left, right, top, bottom } = scene.foreground;
    const x = offsetX + left * scale * scene.width,
      y = offsetY + top * scale * scene.height;
    const w = (right - left) * scale * scene.width,
      h = (bottom - top) * scale * scene.height;
    svg += `<g transform="translate(${x} ${y})"><rect width="${w}" height="${h}" fill="#96643d"/><rect width="${w}" height="${h * 0.09}" fill="#ce9b69"/><rect x="${w * 0.87}" y="${h * 0.09}" width="${w * 0.13}" height="${h * 0.91}" fill="#684326"/></g>`;
  }
  const bytes = await sharp(Buffer.from(svg + "</svg>"))
    .removeAlpha()
    .png()
    .toBuffer();
  const board: Board = {
    kind: "board",
    renderer: "composition-v8",
    geometryHash: digest(scene),
    preparedHash: digest(bytes),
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
  return { board, bytes, colors };
}
