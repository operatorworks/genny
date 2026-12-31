import {
  near,
  far,
  photoFov,
  photoTransform,
  bones,
  type FigureRig,
  type ShotCamera,
  type CustomCamera,
  type PhotoCrop,
} from "@genny/contracts";
import {
  add,
  sub,
  mul,
  rotate,
  inverse,
  hidden,
  landmarks,
  type V,
} from "./rig.js";
export type View = { width: number; height: number } & (
  | { camera: ShotCamera; photoCrop: PhotoCrop }
  | { camera: CustomCamera; photoCrop?: PhotoCrop }
);
export { near, far, photoFov };
export function square(width: number, height: number) {
  const size = Math.min(width, height);
  return { size, left: (width - size) / 2, top: (height - size) / 2 };
}
export function projection(s: View, side: number) {
  const c = s.camera,
    photo = c.mode === "photo";
  const { scale, offsetX, offsetY } = photoTransform(
    side,
    photo ? s.photoCrop : undefined,
  );
  const cx = photo ? (s.width * scale) / 2 + offsetX : side / 2,
    cy = photo ? (s.height * scale) / 2 + offsetY : side / 2;
  const f =
    (photo ? s.height * scale : side) /
    (2 * Math.tan(((photo ? photoFov : c.fov) * Math.PI) / 360));
  function camera(v: V) {
    return photo ? v : rotate(inverse(c.orientation), sub(v, c.position));
  }
  function screen([a, b, z]: V) {
    const depth = -z,
      clipped = depth < near || depth > far;
    const x = cx + (f * a) / (depth || near),
      y = cy - (f * b) / (depth || near);
    return {
      x,
      y,
      depth,
      clipped,
      outside: clipped || x < 0 || y < 0 || x >= side || y >= side,
    };
  }
  function world(x: number, y: number, d: number) {
    const v: V = [((x - cx) * d) / f, ((cy - y) * d) / f, -d];
    return photo ? v : add(c.position, rotate(c.orientation, v));
  }
  const planes = [
    ([, , z]: V) => -z - near,
    ([, , z]: V) => far + z,
    ([x, , z]: V) => f * x - cx * z,
    ([x, , z]: V) => -f * x - (side - cx) * z,
    ([, y, z]: V) => -f * y - cy * z,
    ([, y, z]: V) => f * y - (side - cy) * z,
  ];
  return { camera, screen, world, planes, scale, offsetX, offsetY, f, cx, cy };
}
export function project(s: View, p: V, side: number) {
  const view = projection(s, side);
  return view.screen(view.camera(p));
}
export type Segment = [number, number, number, number];
export function projectScene(
  s: View & { figures: { id: string; rig: FigureRig }[] },
  side = 512,
) {
  const view = projection(s, side);
  return s.figures.map(({ id, rig }) => {
    const points = landmarks(rig).map(view.camera);
    const segments: Segment[] = [];
    const segmentDepths: [number, number][] = [];
    for (const [i, j] of bones) {
      if (hidden(rig, i) || hidden(rig, j)) continue;
      let a = points[i],
        b = points[j],
        skip = false;
      for (const plane of view.planes) {
        const u = plane(a),
          v = plane(b);
        if (u < 0 && v < 0) {
          skip = true;
          break;
        }
        if (u < 0 || v < 0) {
          const mid = add(a, mul(sub(b, a), u / (u - v)));
          if (u < 0) a = mid;
          else b = mid;
        }
      }
      if (!skip) {
        const p = view.screen(a),
          q = view.screen(b);
        segments.push([p.x, p.y, q.x, q.y]);
        segmentDepths.push([p.depth, q.depth]);
      }
    }
    return {
      figureId: id,
      points: points.map((p, i) => ({
        ...view.screen(p),
        hidden: hidden(rig, i),
      })),
      segments,
      segmentDepths,
    };
  });
}

// Drag in the plane through the grabbed point. Depth varies reciprocally
// along a projected segment, including when a frustum plane cut it short.
export function depthOnSegment(
  [x1, y1, x2, y2]: Segment,
  [a, b]: [number, number],
  x: number,
  y: number,
) {
  const dx = x2 - x1,
    dy = y2 - y1;
  const t = Math.max(
    0,
    Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)),
  );
  return 1 / ((1 - t) / a + t / b);
}
