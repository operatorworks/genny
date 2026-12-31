import { SceneObject, type SolidPart, type Quat } from "@genny/contracts";
import { add, sub, mul, rotate, compose, unit, cross, type V } from "./rig.js";

export const swatches = [
  ["Teal", "#24b6ae"],
  ["Amber", "#f6ad32"],
  ["Violet", "#9966e7"],
  ["Coral", "#ff7466"],
  ["Blue", "#438ded"],
  ["Lime", "#a9cf38"],
  ["Pink", "#f573b5"],
  ["Cyan", "#52d7fc"],
  ["Brown", "#a76b47"],
  ["Green", "#36b461"],
  ["Red", "#d13544"],
  ["Yellow", "#f7df52"],
] as const;
export const axes: V[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
export function center(parts: SolidPart[]) {
  return mul(
    parts.reduce<V>((v, p) => add(v, p.position), [0, 0, 0]),
    1 / parts.length,
  );
}
type Transform = { move: V } | { turn: Quat } | { scale: number } | { size: V };
export function transformObject(
  o: SceneObject,
  change: Transform,
  partId?: string,
) {
  const pivot = center(o.parts);
  const individual = !!partId || o.parts.length === 1;
  if ("size" in change && !individual) return;
  const parts = o.parts.map((p) => {
    if (partId && p.id !== partId) return p;
    const offset = sub(p.position, pivot);
    if ("move" in change)
      return { ...p, position: add(p.position, change.move) };
    if ("turn" in change)
      return {
        ...p,
        position: individual
          ? p.position
          : add(pivot, rotate(change.turn, offset)),
        orientation: individual
          ? compose(p.orientation, change.turn)
          : compose(change.turn, p.orientation),
      };
    if ("size" in change) return { ...p, size: change.size };
    return {
      ...p,
      size: mul(p.size, change.scale),
      position: individual ? p.position : add(pivot, mul(offset, change.scale)),
    };
  });
  return SceneObject.safeParse({ ...o, parts }).data;
}

export function buildSolid({ position, orientation, size, shape }: SolidPart) {
  const vertices: { position: V; normal: V }[] = [],
    triangles: [number, number, number][] = [];
  function vertex(point: V, n: V) {
    const scaled = point.map((x, i) => (x * size[i]) / 2) as V;
    const normal = unit(rotate(orientation, n.map((x, i) => x / size[i]) as V));
    return (
      vertices.push({
        position: add(position, rotate(orientation, scaled)),
        normal,
      }) - 1
    );
  }
  function quad(a: number, b: number, c: number, d: number) {
    triangles.push([a, b, c], [a, c, d]);
  }
  if (shape === "cube") {
    axes.forEach((axis, i) => {
      for (const sign of [-1, 1]) {
        const n = mul(axis, sign),
          u = axes[(i + 1) % 3],
          v = cross(n, u);
        const corner = (a: number, b: number) =>
          vertex(add(n, add(mul(u, a), mul(v, b))), n);
        quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1));
      }
    });
  } else {
    // Increasing longitude winds counterclockwise seen from above.
    const ring = (fn: (dir: V) => number) =>
      Array.from({ length: 16 }, (_, i) => {
        const t = (i * Math.PI) / 8;
        return fn([Math.cos(t), 0, -Math.sin(t)]);
      });
    const sphere = shape === "sphere";
    let previous: number[] = [];
    const steps = sphere ? 8 : 1;
    for (let j = 0; j <= steps; j++) {
      const t = Math.PI * (j / steps - 0.5),
        y = sphere ? Math.sin(t) : 2 * j - 1;
      const row = ring((dir) => {
        const p = add(mul(dir, sphere ? Math.cos(t) : 1), [0, y, 0]);
        return vertex(p, sphere ? p : dir);
      });
      if (j)
        row.forEach((a, i) => {
          const k = (i + 1) % 16;
          if (!sphere || j > 1)
            triangles.push([previous[i], previous[k], row[k]]);
          if (!sphere || j < steps) triangles.push([previous[i], row[k], a]);
        });
      previous = row;
      if (!sphere) {
        const n: V = [0, y, 0],
          c = vertex(n, n),
          cap = ring((dir) => vertex(add(dir, n), n));
        cap.forEach((a, i) => {
          const b = cap[(i + 1) % 16];
          triangles.push(y > 0 ? [c, a, b] : [c, b, a]);
        });
      }
    }
  }
  return { vertices, triangles };
}
