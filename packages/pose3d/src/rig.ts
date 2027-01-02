import {
  templateLengths,
  pelvis,
  chest,
  neck,
  type FigureRig,
  type Quat,
  type Vec3,
} from "@genny/contracts";
export type V = Vec3;
export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
export const sub = (a: V, b: V) => add(a, mul(b, -1));
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: V) => Math.hypot(...a);
export const distance = (a: V, b: V) => norm(sub(a, b));
export const unit = (a: V, fallback: V = [0, 1, 0]) =>
  norm(a) > 1e-9 ? mul(a, 1 / norm(a)) : fallback;
export const clamp = (x: number, a: number, b: number) =>
  Math.max(a, Math.min(b, x));
export const identity = (): Quat => [0, 0, 0, 1];
export const inverse = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
export const axis = (v: V, t: number): Quat => [
  ...mul(unit(v), Math.sin(t / 2)),
  Math.cos(t / 2),
];
export function compose([a, b, c, d]: Quat, [x, y, z, w]: Quat): Quat {
  const q = [
    d * x + a * w + b * z - c * y,
    d * y + b * w + c * x - a * z,
    d * z + c * w + a * y - b * x,
    d * w - a * x - b * y - c * z,
  ];
  return q.map((n) => n / Math.hypot(...q)) as Quat;
}
export function rotate([x, y, z, w]: Quat, v: V) {
  const u: V = [x, y, z],
    t = mul(cross(u, v), 2);
  return add(v, add(mul(t, w), cross(u, t)));
}
export function align(a: V, b: V): Quat {
  const u = unit(a),
    v = unit(b),
    n = cross(u, v);
  if (norm(n) < 1e-9)
    return dot(u, v) > 0
      ? identity()
      : axis(cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]), Math.PI);
  return axis(n, Math.atan2(norm(n), dot(u, v)));
}
export function neutralRig(): FigureRig {
  return {
    template: 1,
    root: [0, 0, -2.4],
    orientation: identity(),
    scale: 1,
    lengths: [...templateLengths],
    rotations: templateLengths.map(identity),
    slots: Array.from({ length: 33 }, () => ({
      confidence: 0,
      hidden: false,
      provenance: "estimated",
    })),
  };
}
export const parents = [
  neck,
  ...Array(10).fill(neck),
  chest,
  chest,
  11,
  12,
  13,
  14,
  15,
  16,
  15,
  16,
  15,
  16,
  pelvis,
  pelvis,
  23,
  24,
  25,
  26,
  27,
  28,
  27,
  28,
  -1,
  pelvis,
  chest,
] as number[];
const directions: V[] = [
  [0, 0, 1],
  // Eye corners follow the curved frontal surface around the brow.
  [0.016, 0.025, 0.101],
  [0.032, 0.025, 0.096],
  [0.047, 0.025, 0.087],
  [-0.016, 0.025, 0.101],
  [-0.032, 0.025, 0.096],
  [-0.047, 0.025, 0.087],
  [1, 0, 0],
  [-1, 0, 0],
  [0.028, -0.047, 0.096],
  [-0.028, -0.047, 0.096],
  [1, 0, 0],
  [-1, 0, 0],
  [0.26, -1, -0.12],
  [-0.26, -1, -0.12],
  [0.08, -1, 0.25],
  [-0.08, -1, 0.25],
  [0.29, -1, 0],
  [-0.29, -1, 0],
  [0, -1, 0.2],
  [0, -1, 0.2],
  [-0.25, -1, 0.5],
  [0.25, -1, 0.5],
  [1, 0, 0],
  [-1, 0, 0],
  [0.04, -1, 0.05],
  [-0.04, -1, 0.05],
  [0, -1, -0.05],
  [0, -1, -0.05],
  [0, -1, -0.6],
  [0, -1, -0.6],
  [0, -0.45, 1],
  [0, -0.45, 1],
  [0, 0, 0],
  [0, 1, 0],
  [0, 1, 0],
];
export const traversal = [
  chest,
  neck,
  ...Array.from({ length: 33 }, (_, i) => i),
];
export function skeleton(r: FigureRig) {
  const p: V[] = [],
    q: Quat[] = [];
  p[pelvis] = r.root;
  q[pelvis] = r.orientation;
  for (const i of traversal) {
    const parent = parents[i];
    q[i] = compose(q[parent], r.rotations[i]);
    p[i] = add(
      p[parent],
      rotate(q[i], mul(unit(directions[i]), r.scale * r.lengths[i])),
    );
  }
  return { p, q };
}
export const landmarks = (r: FigureRig) => skeleton(r).p.slice(0, 33);
export function hidden(r: FigureRig, i: number): boolean {
  return (
    i < 33 &&
    (r.slots[i].hidden ||
      (i > 0 && i <= 10 ? r.slots[0].hidden : hidden(r, parents[i])))
  );
}
// Aim a bone in world space while retaining twist and parent-relative storage.
export function aim(r: FigureRig, i: number, target: V) {
  const { p, q } = skeleton(r),
    parent = parents[i];
  r.rotations[i] = compose(
    inverse(q[parent]),
    compose(align(sub(p[i], p[parent]), sub(target, p[parent])), q[i]),
  );
}

// Keep fitted lengths within the FigureRig schema, in unscaled rig units.
export function fitLength(index: number, length: number) {
  const base = templateLengths[index];
  return clamp(length, base / 2, base * 2);
}

// Rebuild local rotations from world-space pins. Unpinned details (hands,
// feet and face) travel with their attachment without inheriting its twist.
export function fitPins(input: FigureRig, pins: Map<number, V>) {
  const rig = structuredClone(input);
  const { p, q } = skeleton(input);
  const targets = new Map(pins);
  // A nose handle locates the whole head. Carry its facial features
  // with the neck instead of stretching the nose bone.
  const nose = pins.get(0);
  if (nose) {
    targets.set(neck, add(p[neck], sub(nose, p[0])));
    for (let i = 0; i <= 10; i++) targets.delete(i);
  }
  for (const [center, a, b] of [
    [pelvis, 23, 24],
    [chest, 11, 12],
  ]) {
    const left = pins.get(a),
      right = pins.get(b);
    if (left && right && !pins.has(center))
      targets.set(center, mul(add(left, right), 0.5));
  }
  const root = targets.get(pelvis);
  if (root && root.every((v) => Math.abs(v) <= 100)) rig.root = root;
  p[pelvis] = rig.root;
  let constrained = false;
  for (const i of traversal) {
    const parent = parents[i],
      target = targets.get(i);
    const old = rotate(
      q[i],
      mul(unit(directions[i]), input.lengths[i] * input.scale),
    );
    let offset = old;
    if (target) {
      const ray = sub(target, p[parent]);
      const length = norm(ray) / input.scale;
      const bounded = fitLength(i, length);
      constrained ||= Math.abs(length - bounded) > 1e-8;
      rig.lengths[i] = bounded;
      offset = mul(unit(ray, unit(old)), bounded * input.scale);
      q[i] = compose(align(old, offset), q[i]);
    }
    rig.rotations[i] = compose(inverse(q[parent]), q[i]);
    p[i] = add(p[parent], offset);
  }
  return { rig, constrained };
}
