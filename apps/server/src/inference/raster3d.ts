import type { Board, PoseScene } from "@genny/contracts";
import {
  add,
  mul,
  sub,
  projection,
  projectScene,
  buildMannequin,
  buildSolid,
  swatches,
  guides,
  rotate,
  inverse,
  clamp,
  type V,
  type Surface,
} from "@genny/pose3d";
import { contacts } from "./contacts.js";

type Vertex = { p: V; u: number; v: number; light: number };
type Screen = Vertex & { x: number; y: number; inv: number };
type View = ReturnType<typeof projection>;

// Sutherland-Hodgman in camera space. Clip the attributes as well as positions
// before division, including when an edge starts behind the eye.
function clip(polygon: Vertex[], plane: (point: V) => number) {
  const output: Vertex[] = [];
  let a = polygon.at(-1)!,
    da = plane(a.p);
  for (const b of polygon) {
    const db = plane(b.p);
    if (da < 0 !== db < 0) {
      const t = da / (da - db);
      output.push({
        p: add(a.p, mul(sub(b.p, a.p), t)),
        u: a.u + (b.u - a.u) * t,
        v: a.v + (b.v - a.v) * t,
        light: a.light + (b.light - a.light) * t,
      });
    }
    if (db >= 0) output.push(b);
    a = b;
    da = db;
  }
  return output;
}
function screen(view: View, v: Vertex): Screen {
  const { x, y, depth } = view.screen(v.p);
  return { ...v, x, y, inv: 1 / depth };
}
function paintGuides(
  scene: PoseScene,
  width: number,
  rgb: Uint8Array,
  owner: Uint16Array,
) {
  function rect(
    left: number,
    top: number,
    right: number,
    bottom: number,
    color: number,
  ) {
    const x0 = Math.round(left * width),
      x1 = Math.round(right * width),
      y1 = Math.round(bottom * width);
    for (let y = Math.round(top * width); y < y1; y++) {
      owner.fill(0, y * width + x0, y * width + x1);
      for (let x = x0; x < x1; x++) {
        const i = 3 * (y * width + x);
        rgb[i] = color >> 16;
        rgb[i + 1] = color >> 8;
        rgb[i + 2] = color;
      }
    }
  }
  rect(0, 0, 1, 1, 0xdad7d0);
  const { seat, foreground } = guides(scene);
  for (const box of seat) rect(...box);
  return () => {
    for (const box of foreground) rect(...box);
  };
}
const texel = (x: number, y: number) =>
  3 * (Math.round(y) * 512 + Math.round(x));
const swatch = {
  head: texel(256, 36),
  nose: texel(256, 93),
  neck: texel(230, 98),
  hand: texel(230, 98),
  shirt: texel(256, 275),
  sleeve: texel(256, 275),
  trousers: texel(223, 491),
  shoe: texel(223, 491),
};
// Keep the crop inside the studio portrait. The outside of the original
// head box includes the wall and collar, so feather into hair and cheek
// samples before the UV edge instead of drawing that whole rectangle.
function material(surface: Surface, u: number, v: number) {
  const { part, frontal } = surface;
  let base = swatch[part],
    patch = base,
    alpha = 0;
  if ((frontal && part === "head") || part === "nose") {
    if (v > 0.39) base = swatch.neck;
    const radius2 = (u - 0.5) ** 2 + (v - 0.5) ** 2;
    alpha = clamp((0.235 - radius2) * 14, 0, 1);
    // The portrait nose is lower than the center of its source box.
    // Align it with the shared face/nose UV origin without sampling the collar.
    const y = v <= 0.46 ? 24 + v * 165 : 100 + (v - 0.46) * 75;
    patch = texel(216 + 80 * u, y);
  } else if (frontal && part === "shirt") {
    alpha = clamp(Math.min(u, 1 - u, v, 1 - v) * 7, 0, 1);
    patch = texel(192 + 128 * u, 205 + 176 * v);
  }
  return { base, patch, alpha };
}
type Frame = {
  width: number;
  rgb: Uint8Array;
  owner: Uint16Array;
  invDepth: Float64Array;
};
type Entry =
  | { kind: "figure"; surface: Surface; pixels: Uint8Array }
  | { kind: "solid"; id: string; color: number[] };
export type ObjectBounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  x: number;
  y: number;
};
function triangle(
  { width, rgb, owner, invDepth }: Frame,
  token: number,
  entry: Entry,
  a: Screen,
  b: Screen,
  c: Screen,
) {
  const bx = b.x - a.x,
    by = b.y - a.y,
    cx = c.x - a.x,
    cy = c.y - a.y;
  const det = bx * cy - by * cx;
  // Front faces wind clockwise after the Y flip into image coordinates.
  if (det >= -1e-10) return;
  const left = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x) - 0.5)),
    right = Math.min(width - 1, Math.floor(Math.max(a.x, b.x, c.x) - 0.5));
  const top = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y) - 0.5)),
    bottom = Math.min(width - 1, Math.floor(Math.max(a.y, b.y, c.y) - 0.5));
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const dx = x + 0.5 - a.x,
        dy = y + 0.5 - a.y;
      const wb = (dx * cy - dy * cx) / det,
        wc = (bx * dy - by * dx) / det,
        wa = 1 - wb - wc;
      if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
      const i = y * width + x;
      const A = wa * a.inv,
        B = wb * b.inv,
        C = wc * c.inv,
        d = A + B + C;
      // Coplanar solids can differ by a few ulps after interpolation.
      // Keep the original comparison for the figure-only render.
      if (
        d <= invDepth[i] ||
        (entry.kind === "solid" && d - invDepth[i] <= Number.EPSILON * 16 * d)
      )
        continue;
      invDepth[i] = d;
      owner[i] = token;
      if (entry.kind === "solid") {
        const light = (A * a.light + B * b.light + C * c.light) / d;
        for (let k = 0; k < 3; k++)
          rgb[3 * i + k] = Math.round(entry.color[k] * light);
        continue;
      }
      const { surface, pixels } = entry;
      const u = (A * a.u + B * b.u + C * c.u) / d,
        v = (A * a.v + B * b.v + C * c.v) / d;
      const { base, patch, alpha } = material(surface, u, v);
      // The portrait already contains facial shadows, especially on the nose.
      const light =
        surface.part === "nose"
          ? 1
          : ((A * a.light + B * b.light + C * c.light) / d) *
            (surface.part === "shoe" ? 0.42 : 1);
      for (let k = 0; k < 3; k++)
        rgb[i * 3 + k] = Math.round(
          (pixels[base + k] * (1 - alpha) + pixels[patch + k] * alpha) * light,
        );
    }
}
export type RasterInput = {
  scene: PoseScene;
  width: number;
  side: number;
  portraits: Uint8Array[];
};
export function rasterize({ scene, width, side, portraits }: RasterInput) {
  const size = width * width,
    view = projection(scene, width);
  const rgb = new Uint8Array(size * 3),
    owner = new Uint16Array(size),
    invDepth = new Float64Array(size);
  const frame = { width, rgb, owner, invDepth };
  const foreground = paintGuides(scene, width, rgb, owner);
  const surfaces: Entry[] = [];
  const camera = scene.camera;
  function vertex({
    position,
    normal,
    uv: [u, v] = [0, 0],
  }: {
    position: V;
    normal: V;
    uv?: [number, number];
  }) {
    const [x, y, z] =
      camera.mode === "custom"
        ? rotate(inverse(camera.orientation), normal)
        : normal;
    const light = clamp(0.8 + 0.29 * z + 0.09 * y - 0.05 * x, 0.7, 1);
    return { p: view.camera(position), u, v, light };
  }
  function draw(entry: Entry, polygon: Vertex[]) {
    for (const plane of view.planes) {
      polygon = clip(polygon, plane);
      if (polygon.length < 3) break;
    }
    if (polygon.length < 3) return;
    const token = surfaces.push(entry);
    const projected = polygon.map((v) => screen(view, v));
    for (let i = 2; i < projected.length; i++)
      triangle(
        frame,
        token,
        entry,
        projected[0],
        projected[i - 1],
        projected[i],
      );
  }
  // Equal depths retain the first surface in stable owner and part order.
  for (const figure of scene.figures.toSorted((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const pixels = portraits[scene.figures.indexOf(figure)];
    const mesh = buildMannequin(figure);
    if (mesh.triangles.length > 4096)
      throw Error("Mannequin exceeds the triangle budget");
    const vertices = mesh.vertices.map(vertex);
    for (const surface of mesh.triangles)
      draw(
        { kind: "figure", surface, pixels },
        surface.indices.map((i) => vertices[i]),
      );
  }
  scene.objects?.forEach((o, index) => {
    const hex = parseInt(swatches[index][1].slice(1), 16);
    const entry: Entry = {
      kind: "solid",
      id: o.id,
      color: [hex >> 16, (hex >> 8) & 255, hex & 255],
    };
    for (const part of o.parts) {
      const mesh = buildSolid(part),
        vertices = mesh.vertices.map(vertex);
      for (const face of mesh.triangles)
        draw(
          entry,
          face.map((i) => vertices[i]),
        );
    }
  });
  foreground();
  return { rgb, ...summarize(scene, side, frame, surfaces) };
}
function summarize(
  scene: PoseScene,
  side: number,
  { owner, width, invDepth }: Frame,
  surfaces: Entry[],
) {
  const k = width / side;
  const targets: Board["targets"] = projectScene(scene, side).map(
    ({ figureId, points, segments }) => ({
      figureId,
      segments,
      shirt: false,
      trousers: false,
      points: points.map((p) => (p.hidden || p.outside ? null : [p.x, p.y])),
      depth: points.map((p) => (p.hidden || p.outside ? null : p.depth)),
      visibility: points.map((p) =>
        p.hidden ? "hidden" : p.outside ? "outside" : "occluded",
      ),
    }),
  );
  const extents = targets.map(() => ({
    left: width,
    top: width,
    right: 0,
    bottom: 0,
  }));
  const stats = new Map(
    scene.objects?.map((o) => [
      o.id,
      {
        left: width,
        top: width,
        right: 0,
        bottom: 0,
        sumX: 0,
        sumY: 0,
        count: 0,
        best: Infinity,
      },
    ]),
  );
  const index = surfaces.map((e) =>
    e.kind === "figure"
      ? targets.findIndex((t) => t.figureId === e.surface.owner)
      : -1,
  );
  for (let i = 0; i < owner.length; i++) {
    const id = owner[i] - 1,
      entry = surfaces[id];
    if (!entry) continue;
    const who = index[id],
      extent = entry.kind === "solid" ? stats.get(entry.id)! : extents[who];
    const x = i % width,
      y = Math.floor(i / width);
    extent.left = Math.min(extent.left, x);
    extent.top = Math.min(extent.top, y);
    extent.right = Math.max(extent.right, x + 1);
    extent.bottom = Math.max(extent.bottom, y + 1);
    if (entry.kind === "solid") {
      const extent = stats.get(entry.id)!;
      extent.count++;
      extent.sumX += x + 0.5;
      extent.sumY += y + 0.5;
      continue;
    }
    const part = entry.surface.part;
    if (part === "shirt" || part === "sleeve") targets[who].shirt = true;
    if (part === "trousers") targets[who].trousers = true;
  }
  // A centroid can be in empty space between parts. Pick the closest owned pixel.
  const bounds = new Map<string, ObjectBounds>();
  if (stats.size)
    for (let i = 0; i < owner.length; i++) {
      const e = surfaces[owner[i] - 1];
      if (e?.kind !== "solid") continue;
      const a = stats.get(e.id)!,
        x = (i % width) + 0.5,
        y = Math.floor(i / width) + 0.5;
      const d = (x - a.sumX / a.count) ** 2 + (y - a.sumY / a.count) ** 2;
      if (d < a.best) {
        a.best = d;
        const { left, top, right, bottom } = a;
        bounds.set(e.id, { left, top, right, bottom, x, y });
      }
    }
  const cells = extents.map(({ left, top, right, bottom }) => ({
    left,
    top,
    width: right - left,
    height: bottom - top,
  }));
  const at = (x: number, y: number) =>
    Math.min(width - 1, Math.floor(y * k)) * width +
    Math.min(width - 1, Math.floor(x * k));
  // A projected endpoint is usually inside the mannequin. Test the incident
  // surface rather than comparing its center depth directly to the z-buffer.
  const evidence = targets.map((target, i) =>
    target.points.map((point, j) => {
      if (!point) return;
      const pixel = at(...point),
        entry = surfaces[owner[pixel] - 1];
      if (entry?.kind !== "figure") return;
      const { surface } = entry;
      // The rear of a head cannot provide evidence for the eyes, mouth or nose.
      const rearFace =
        surface.part === "head" && !surface.frontal && j !== 7 && j !== 8;
      if (
        !rearFace &&
        surface.owner === target.figureId &&
        surface.joints.includes(j)
      ) {
        const radius =
          (j <= 10
            ? 0.035
            : j === 11 || j === 12 || j === 23 || j === 24
              ? 0.2
              : 0.11) * scene.figures[i].rig.scale;
        if (target.depth[j]! - 1 / invDepth[pixel] <= radius)
          target.visibility[j] = "visible";
      }
      return surface;
    }),
  );
  return {
    bounds,
    targets,
    cells,
    contacts: contacts(scene, targets, evidence, side),
  };
}
