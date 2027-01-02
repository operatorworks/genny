import type { FigureRig } from "@genny/contracts";
import {
  type V,
  add,
  mul,
  sub,
  unit,
  aim,
  dot,
  rotate,
  axis,
  norm,
  clamp,
  skeleton,
  align,
} from "./rig.js";

export function solveLimb(
  input: FigureRig,
  end: number,
  target: V,
  swivel = 0,
  pole?: V,
) {
  if (![15, 16, 27, 28].includes(end)) throw Error("Select a wrist or ankle");
  const rig = structuredClone(input),
    { p, q } = skeleton(rig),
    start = p[end - 4],
    middle = end - 2;
  const a = rig.scale * rig.lengths[middle],
    b = rig.scale * rig.lengths[end];
  const ray = sub(target, start),
    previous = unit(sub(p[end], start)),
    u = unit(ray, previous);
  const limit = ((end < 20 ? 155 : 150) * Math.PI) / 180;
  // Leave a small bend at full extension to retain the last pole in the rig.
  const d = clamp(
    norm(ray),
    Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(limit)),
    a + b - 1e-6,
  );
  // Imported rigs may already be beyond the reach solver's bend limits.
  // A pole or swivel edit must never pull a stationary wrist or ankle inward.
  if ((pole || swivel) && Math.abs(norm(ray) - d) > 1e-9)
    return { rig: input, unreachable: true };
  const along = (d * d + a * a - b * b) / (2 * d);
  const plane = (v: V, n: V) => sub(v, mul(n, dot(v, n)));
  // Transport the previous bend with the reach direction. At a 180 degree
  // reversal rotate around the bend itself rather than an arbitrary world axis.
  const prior = plane(sub(p[middle], start), previous);
  const transported =
    dot(previous, u) < -1 + 1e-8 ? prior : rotate(align(previous, u), prior);
  const fallback = rotate(q[end - 4], [
    end % 2 ? 0.35 : -0.35,
    0,
    end < 20 ? -1 : 1,
  ]);
  const perpendicular = unit(
    plane(Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], u),
  );
  const last = unit(
    plane(transported, u),
    unit(plane(fallback, u), perpendicular),
  );
  const bend = rotate(
    axis(u, swivel),
    pole ? unit(plane(sub(pole, start), u), last) : last,
  );
  aim(
    rig,
    middle,
    add(
      start,
      add(
        mul(u, along),
        mul(bend, Math.sqrt(Math.max(0, a * a - along * along))),
      ),
    ),
  );
  aim(rig, end, add(start, mul(u, d)));
  for (const i of [middle, end]) rig.slots[i].provenance = "edited";
  return { rig, unreachable: Math.abs(norm(ray) - d) > 1e-5 };
}
