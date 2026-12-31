import {
  DraftScene,
  SceneObject,
  type PoseScene,
  type SolidPart,
} from "@genny/contracts";
import {
  buildSolid,
  center,
  near,
  far,
  identity,
  projection,
  projectScene,
  clamp,
  sub,
  transformObject,
  type V,
} from "@genny/pose3d";

export function placeObject(s: PoseScene, shape: SolidPart["shape"]) {
  const lens = projection(s, 512),
    objects = s.objects ?? [];
  const joints = projectScene(s).flatMap((f) =>
    f.points.filter((p) => !p.hidden && !p.clipped),
  );
  const boxes = objects.flatMap((o) =>
    o.parts.map((part) => {
      const points = buildSolid(part)
        .vertices.map((v) => lens.screen(lens.camera(v.position)))
        .filter((p) => !p.clipped);
      const xs = points.map((p) => p.x),
        ys = points.map((p) => p.y);
      return {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      };
    }),
  );
  const eye = lens.world(256, 256, 0);
  let best = Infinity,
    position: V | undefined;
  // Try the three central slots first, then the rows above and below them.
  for (const y of [256, 128, 384])
    for (const x of [384, 128, 256]) {
      const dir = sub(lens.world(x, y, 1), eye);
      let depth = far;
      dir.forEach((v, i) => {
        if (v) depth = Math.min(depth, (Math.sign(v) * 100 - eye[i]) / v);
      });
      if (depth < near) continue;
      // Stay inside the box when recomputing a ray at its rounded exit depth.
      depth = clamp(depth * (1 - 1e-12), near, 2.4);
      const pos = lens.world(x, y, depth);
      if (pos.some((v) => Math.abs(v) > 100)) continue;
      const radius = (0.1 * lens.f) / Math.max(near, depth - 0.1);
      const overlaps = boxes.filter(
        (b) =>
          b.left < x + radius &&
          b.right > x - radius &&
          b.top < y + radius &&
          b.bottom > y - radius,
      ).length;
      const hits = joints.filter(
        (p) =>
          Math.abs(p.x - x) < radius + 14 && Math.abs(p.y - y) < radius + 14,
      ).length;
      const score = overlaps * (joints.length + 1) + hits;
      if (score < best) {
        best = score;
        position = pos;
      }
    }
  if (!position) return;
  const names = new Set(
    objects.flatMap((o) => [o.label, ...o.parts.map((p) => p.name)]),
  );
  let n = 1;
  const prefix = shape[0].toUpperCase() + shape.slice(1) + " ";
  while (names.has(prefix + n)) n++;
  const label = prefix + n;
  const object: SceneObject = {
    id: crypto.randomUUID(),
    label,
    parts: [
      {
        id: crypto.randomUUID(),
        name: label,
        shape,
        position,
        orientation: identity(),
        size: [0.2, 0.2, 0.2],
      },
    ],
  };
  if (DraftScene.safeParse({ ...s, objects: [...objects, object] }).success)
    return object;
}
export function groupObjects(
  objects: SceneObject[],
  ids: string[],
  label: string,
) {
  const selected = objects.filter((o) => ids.includes(o.id));
  if (selected.length < 2) return;
  const group = SceneObject.safeParse({
    label,
    id: crypto.randomUUID(),
    parts: selected.flatMap((o) => o.parts),
  }).data;
  if (group)
    return {
      group,
      objects: objects.flatMap((o) =>
        o === selected[0] ? [group] : selected.includes(o) ? [] : [o],
      ),
    };
}
export function splitObject(o: SceneObject) {
  return o.parts.map((p) => ({
    id: crypto.randomUUID(),
    label: p.name,
    parts: [p],
  }));
}
export function target(s: PoseScene, id: string) {
  const object = s.objects?.find(
    (o) => o.id === id || o.parts.some((p) => p.id === id),
  );
  if (!object) return;
  const part =
    object.parts.length === 1
      ? object.parts[0]
      : object.parts.find((p) => p.id === id);
  return { object, part, point: part?.position ?? center(object.parts) };
}
export function slide(
  s: PoseScene,
  id: string,
  dx: number,
  dy: number,
  dz = 0,
) {
  const t = target(s, id);
  if (!t) return;
  const lens = projection(s, 512),
    p = lens.screen(lens.camera(t.point));
  if (p.clipped || clamp(p.depth + dz, near, far) !== p.depth + dz) return;
  const move = sub(lens.world(p.x + dx, p.y + dy, p.depth + dz), t.point);
  const next = transformObject(t.object, { move }, t.part?.id);
  if (next) return s.objects!.map((o) => (o === t.object ? next : o));
}
