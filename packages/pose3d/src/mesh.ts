import {
  chest,
  neck,
  pelvis,
  type FigureRig,
  type PoseScene,
  type Quat,
} from "@genny/contracts";
import {
  add,
  align,
  compose,
  cross,
  distance,
  hidden,
  mul,
  rotate,
  skeleton,
  sub,
  unit,
  type V,
} from "./rig.js";

type Part =
  "head" | "nose" | "neck" | "shirt" | "sleeve" | "hand" | "trousers" | "shoe";
export type MeshVertex = { position: V; normal: V; uv: [number, number] };
export type Surface = {
  owner: string;
  part: Part;
  joints: number[];
  indices: [number, number, number];
  frontal: boolean;
};
// Cross sections in a part's local frame, from bottom to top.
type Ring = [y: number, halfWidth: number, depth: number, centerZ?: number];
const face = Array.from({ length: 11 }, (_, i) => i);
export const wristRadius = 0.039,
  shoulderRadius = 0.069;

// Screen proximity alone is insufficient. Permit two centimetres of
// separation beyond the scaled surfaces to account for fitting error.
export function contactLimits(
  kind: "clasp" | "shoulder",
  side: number,
  wristScale: number,
  otherScale: number,
) {
  const clasp = kind === "clasp";
  return {
    pixels: ((clasp ? 12 : 36) * side) / 512,
    reach:
      wristRadius * wristScale +
      (clasp ? wristRadius : shoulderRadius) * otherScale +
      0.02,
  };
}

export function buildMannequin({ id, rig }: { id: string; rig: FigureRig }) {
  const { p, q } = skeleton(rig);
  const vertices: MeshVertex[] = [],
    triangles: Surface[] = [];
  const s = rig.scale;
  // Revolve closed profiles. Use a single vertex at each pole so the mesh
  // has no degenerate triangles, even for sharply tapered elbows and toes.
  function section(
    part: Part,
    joints: number[],
    origin: V,
    orientation: Quat,
    rings: Ring[],
    sides = 8,
    uv?: (v: V) => [number, number],
  ) {
    let lower: number[] = [];
    for (const [i, [y, rx, rz, z = 0]] of rings.entries()) {
      const [y0, x0, d0, z0 = 0] = rings[Math.max(0, i - 1)];
      const [y1, x1, d1, z1 = 0] = rings[Math.min(rings.length - 1, i + 1)];
      const ring: number[] = [];
      for (let j = 0; j < (rx ? sides : 1); j++) {
        const angle = (2 * Math.PI * j) / sides;
        const sin = Math.sin(angle),
          cos = Math.cos(angle);
        const local: V = [rx * sin, y, z + rz * cos];
        const normal: V = rx
          ? unit(
              cross(
                [rx * cos, 0, -rz * sin],
                [(x1 - x0) * sin, y1 - y0, (d1 - d0) * cos + z1 - z0],
              ),
            )
          : [0, i === 0 ? -1 : 1, 0];
        ring.push(vertices.length);
        vertices.push({
          position: add(origin, rotate(orientation, mul(local, s))),
          normal: rotate(orientation, normal),
          uv: uv?.(local) ?? [0, 0],
        });
      }
      if (i)
        for (let j = 0; j < sides; j++) {
          const a = lower[j % lower.length],
            b = lower[(j + 1) % lower.length];
          const c = ring[(j + 1) % ring.length],
            d = ring[j % ring.length];
          const frontal =
            !!uv && Math.cos((2 * Math.PI * (j + 0.5)) / sides) > 0;
          if (a !== b)
            triangles.push({
              owner: id,
              joints,
              part,
              indices: [a, b, c],
              frontal,
            });
          if (c !== d)
            triangles.push({
              owner: id,
              joints,
              part,
              indices: [a, c, d],
              frontal,
            });
        }
      lower = ring;
    }
  }
  function oval(
    part: Part,
    joints: number[],
    center: V,
    orientation: Quat,
    [x, y, z]: V,
    uv?: (v: V) => [number, number],
  ) {
    const rings: Ring[] = [[-y, 0, 0]];
    for (let k = 1; k < 5; k++) {
      const t = (k * Math.PI) / 5;
      rings.push([-y * Math.cos(t), x * Math.sin(t), z * Math.sin(t)]);
    }
    rings.push([y, 0, 0]);
    section(part, joints, center, orientation, rings, 8, uv);
  }
  function joint(part: Part, i: number, r: number) {
    if (!hidden(rig, i)) oval(part, [i], p[i], q[i], [r, r, r]);
  }
  function limb(part: Part, a: number, b: number, r: number, t: number) {
    if (hidden(rig, b)) return;
    const length = distance(p[a], p[b]) / s;
    const frame = compose(
      align(rotate(q[b], [0, -1, 0]), sub(p[b], p[a])),
      q[b],
    );
    section(
      part,
      [a, b],
      p[a],
      frame,
      [
        [-length, 0, 0],
        [-length, t, t],
        [-length * 0.64, t * 0.7 + r * 0.35, t * 0.7 + r * 0.35],
        [-length * 0.16, r, r],
        [0, r * 0.93, r * 0.93],
        [0, 0, 0],
      ],
      10,
    );
  }
  const h = rig.lengths[chest];
  const width = (rig.lengths[11] + rig.lengths[12]) / 2;
  const hips = (rig.lengths[23] + rig.lengths[24]) / 2;
  section(
    "shirt",
    [11, 12, 23, 24],
    p[pelvis],
    q[chest],
    [
      [-0.035, 0, 0],
      [-0.025, hips + 0.052, 0.102],
      [h * 0.2, hips + 0.043, 0.093],
      [h * 0.58, width * 0.91, 0.114],
      [h * 0.82, width + 0.012, 0.12],
      [h * 0.98, width + 0.014, 0.104],
      [h + 0.043, width * 0.96, 0.086],
      [h + 0.061, width * 0.6, 0.071],
      [h + 0.072, 0, 0],
    ],
    16,
    ([x, y]) => [0.5 + x / (2 * width), 1 - y / h],
  );
  oval("trousers", [23, 24], p[pelvis], q[pelvis], [
    hips + 0.066,
    0.125,
    0.119,
  ]);
  if (!hidden(rig, 0)) {
    limb("neck", chest, neck, 0.059, 0.052);
    const w = (rig.lengths[7] + rig.lengths[8]) / 2,
      d = rig.lengths[0];
    const headUV = ([x, y]: V): [number, number] => [
      0.5 + x / (2 * w),
      0.46 - y / 0.253,
    ];
    section(
      "head",
      face,
      p[neck],
      q[neck],
      [
        [-0.137, 0, 0, 0.044],
        [-0.122, w * 0.45, d * 0.51, 0.037],
        [-0.08, w * 0.77, d * 0.83, 0.009],
        [-0.042, w * 0.92, d * 0.99],
        [0, w, d],
        [0.044, w * 0.98, d * 0.98],
        [0.083, w * 0.83, d * 0.86],
        [0.112, w * 0.56, d * 0.6],
        [0.127, 0, 0],
      ],
      16,
      headUV,
    );
    oval("nose", [0], p[0], q[neck], [0.016, 0.027, 0.022], headUV);
  }
  for (const i of [0, 1]) {
    const shoulder = 11 + i,
      elbow = 13 + i,
      wrist = 15 + i,
      hip = 23 + i,
      knee = 25 + i,
      ankle = 27 + i;
    const blade = add(
      p[chest],
      rotate(q[chest], mul([width * (i ? -0.5 : 0.5), -0.096, -0.079], s)),
    );
    oval("shirt", [shoulder], blade, q[chest], [0.072, 0.101, 0.046]);
    // Bridge tilted and asymmetric clavicles even when a shoulder is raised.
    limb("sleeve", chest, shoulder, 0.064, 0.06);
    joint("sleeve", shoulder, shoulderRadius);
    limb("sleeve", shoulder, elbow, 0.064, 0.049);
    joint("sleeve", elbow, 0.049);
    limb("sleeve", elbow, wrist, 0.049, 0.032);
    if (!hidden(rig, wrist)) {
      joint("hand", wrist, wristRadius);
      const tip = 19 + i;
      const frame = compose(
        align(rotate(q[wrist], [0, -1, 0]), sub(p[tip], p[wrist])),
        q[wrist],
      );
      const length = rig.lengths[tip];
      const hand = [wrist, 17 + i, tip, 21 + i];
      section("hand", hand, p[wrist], frame, [
        [-length * 0.68, 0, 0],
        [-length * 0.58, 0.039, 0.019],
        [-length * 0.33, 0.041, 0.024],
        [0, 0.03, 0.024],
        [0.01, 0, 0],
      ]);
      // A single rigid hand. Round the fingertip silhouette and give the
      // thumb its own contour so the edit model can distinguish a palm.
      const side = i ? -1 : 1;
      function digit(x: number, startY: number, endPoint: V, r: number) {
        const start = add(
          p[wrist],
          rotate(frame, mul([side * x, -length * startY, 0], s)),
        );
        const orientation = compose(
          align(rotate(frame, [0, -1, 0]), sub(endPoint, start)),
          frame,
        );
        const end = -distance(start, endPoint) / s;
        section(
          "hand",
          hand,
          start,
          orientation,
          [
            [end - 0.006, 0, 0],
            [end, r * 0.86, r * 0.86],
            [end * 0.45, r, r, 0.002],
            [0, r * 1.06, r * 1.06],
            [0.008, 0, 0],
          ],
          6,
        );
      }
      const between = (t: number) =>
        add(
          add(p[tip], mul(sub(p[17 + i], p[tip]), t)),
          rotate(frame, mul([0, -length * (t < 0.5 ? 0.1 : 0.07), 0], s)),
        );
      digit(-0.031, 0.28, p[21 + i], 0.013);
      digit(-0.018, 0.5, p[tip], 0.0095);
      digit(0, 0.5, between(1 / 3), 0.01);
      digit(0.018, 0.5, between(2 / 3), 0.0095);
      digit(0.035, 0.5, p[17 + i], 0.0085);
    }
    limb("trousers", pelvis, hip, 0.083, 0.075);
    joint("trousers", hip, 0.081);
    limb("trousers", hip, knee, 0.083, 0.056);
    joint("trousers", knee, 0.057);
    limb("trousers", knee, ankle, 0.057, 0.038);
    if (!hidden(rig, ankle)) {
      joint("shoe", ankle, 0.043);
      const length = rig.lengths[31 + i];
      section(
        "shoe",
        [ankle, 29 + i, 31 + i],
        p[ankle],
        q[ankle],
        [
          [-0.093, 0, 0, 0.055],
          [-0.089, 0.055, (length + 0.06) * 0.5, (length - 0.06) * 0.5],
          [-0.046, 0.056, (length + 0.06) * 0.5, (length - 0.06) * 0.5],
          [0.008, 0.043, 0.069, 0.005],
          [0.024, 0, 0],
        ],
        10,
      );
    }
  }
  return { vertices, triangles };
}

type GuideRect = [
  left: number,
  top: number,
  right: number,
  bottom: number,
  color: number,
];
// Props live in final square coordinates and are independent of the lens.
export function guides(scene: Pick<PoseScene, "seat" | "foreground">) {
  const seat: GuideRect[] = [],
    foreground: GuideRect[] = [];
  if (scene.seat) {
    const { left, right, top, floor } = scene.seat;
    const inset = (right - left) * 0.08,
      t = Math.min(right - left, floor - top) * 0.12;
    seat.push([left + inset, top, left + inset + t, floor, 0x775435]);
    seat.push([right - inset - t, top, right - inset, floor, 0x775435]);
    seat.push([left, top, right, top + t, 0xaa7849]);
    seat.push([left, top, right, top + t * 0.3, 0xcfab7c]);
  }
  if (scene.foreground) {
    const { left, right, top, bottom } = scene.foreground;
    const edge = top + (bottom - top) * 0.09;
    foreground.push([left, top, right, bottom, 0x96643d]);
    foreground.push([left, top, right, edge, 0xce9b69]);
    foreground.push([
      right - (right - left) * 0.13,
      edge,
      right,
      bottom,
      0x684326,
    ]);
  }
  return { seat, foreground };
}
