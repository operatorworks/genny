import sharp from "sharp";
import { type Board, type PoseScene } from "@genny/contracts";
import { digest, Problem } from "../common.js";
type Point = [number, number];
const midpoint = (a: Point, b: Point): Point => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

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
    pants = color(223, 491),
    skin = color(256, 59);
  // Estimate build from the outer sleeves against the plain studio wall.
  function span(y: number) {
    const edge = (start: number, step: number) => {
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
    };
    return 512 - edge(0, 1) - edge(511, -1);
  }
  const build = Math.max(
    0.88,
    Math.min(1.27, (span(230) + span(260) + span(290)) / 648),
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
  const radius = w * 0.199 * build;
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
  for (const i of [0, 1]) {
    legs +=
      limb(23 + i, 25 + i, radius * 1.5, radius * 1.15, pants) +
      limb(25 + i, 27 + i, radius * 1.15, radius * 0.82, pants);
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
    const reach = clasp ? radius * 0.85 : 0;
    const cuff: Point | null = wrist
      ? [wrist[0] - Math.cos(angle) * reach, wrist[1] - Math.sin(angle) * reach]
      : null;
    arms +=
      limb(11 + i, 13 + i, radius, radius * 0.85, shirt) +
      limb(13 + i, 15 + i, radius * 0.85, radius * 0.56, shirt, cuff);
    if (cuff) {
      const fingers = Array.from({ length: 4 }, (_, j) => {
        const end = clasp ? 16 - Math.abs(2 - j) : 24 - Math.abs(2 - j) * 2;
        return `<path d="M${j * 3 - 4.5} 9 L${j * 3 - 4.5} ${end}" stroke-width="3.6" stroke="#39231b"/><path d="M${j * 3 - 4.5} 9 L${j * 3 - 4.5} ${end}" stroke-width="3" stroke="${skin}"/>`;
      }).join("");
      arms += `<g transform="translate(${cuff}) rotate(${(angle * 180) / Math.PI - 90}) scale(${((i ? 1 : -1) * w) / 72} ${w / 72})" fill="${skin}" stroke-linecap="round"><path d="M-6 -2 H6 L7 10 Q4 16 -6 12 Z"/>${fingers}<path d="M4 2 L10 10" stroke-width="4" stroke="${skin}"/></g>`;
    }
  }
  const nose = points[0] ?? [x, y - 0.39 * h];
  const sx = (w * build) / 148,
    sy = h / 235;
  const headScale = Math.min(w / 135, (y - nose[1]) / 88);
  const photo = `<image id="p${index}" width="512" height="512" xlink:href="data:image/png;base64,${image.toString("base64")}"/>`;
  const torsoAngle = (Math.atan2(x - hips[0], hips[1] - y) * 180) / Math.PI;
  const torso = `<g transform="translate(${x} ${y}) rotate(${torsoAngle}) scale(${sx} ${sy}) translate(-256 -186)"><clipPath id="body${index}"><path d="M186 163 Q256 115 326 163 L334 427 Q256 459 178 427Z"/></clipPath><use xlink:href="#p${index}" clip-path="url(#body${index})"/></g>`;
  const head =
    headScale > 0
      ? `<g transform="translate(${nose}) scale(${headScale}) translate(-256 -92)"><clipPath id="face${index}"><ellipse cx="256" cy="101" rx="77" ry="100"/></clipPath><use xlink:href="#p${index}" clip-path="url(#face${index})"/></g>`
      : "";
  return `<defs>${photo}</defs>${legs}${torso}${arms}${head}`;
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
  for (const [i, id] of scene.order.entries()) {
    const target = targets.find((t) => t.figureId === id)!;
    const neighbors = targets
      .filter((t) => t !== target)
      .flatMap((t) => t.points.slice(15, 17))
      .filter((p) => p !== null);
    svg += await figure(photo(id), target.points, i, neighbors);
  }
  const bytes = await sharp(Buffer.from(svg + "</svg>"))
    .removeAlpha()
    .png()
    .toBuffer();
  const board: Board = {
    kind: "board",
    renderer: "composition-v3",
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
  return { board, bytes };
}
