import {
  chest,
  neck,
  pelvis,
  templateLengths,
  type FigureRig,
  type Observation,
} from "@genny/contracts";
import {
  type V,
  add,
  aim,
  axis,
  inverse,
  rotate,
  clamp,
  compose,
  distance,
  dot,
  fitPins,
  landmarks,
  mul,
  neutralRig,
  norm,
  parents,
  skeleton,
  sub,
  unit,
} from "./rig.js";
import { projection, square, near, far } from "./project.js";
import { solveLimb } from "./ik.js";

type Sample = { i: number; ray: V; weight: number; world?: V };
const limbs = [15, 16, 27, 28];
const limbJoints = limbs.flatMap((end) => [end - 2, end]);
const articulated = [chest, neck, 11, 12, 23, 24, ...limbJoints];
const variables = [pelvis, ...articulated];
const mid = (a: V, b: V) => mul(add(a, b), 0.5);

function initializeBones(rig: FigureRig, samples: Sample[]) {
  // The detector's world frame belongs to this person only.
  const points: (V | undefined)[] = [];
  for (const { i, world } of samples) points[i] = world;
  for (const [center, a, b] of [
    [pelvis, 23, 24],
    [chest, 11, 12],
    [neck, 7, 8],
  ]) {
    if (points[a] && points[b]) points[center] = mid(points[a]!, points[b]!);
  }
  const left = [23, 11, 7].find(
    (i) =>
      points[i] && points[i + 1] && distance(points[i]!, points[i + 1]!) > 1e-6,
  );
  if (left !== undefined) {
    const [x, y, z] = sub(points[left]!, points[left + 1]!);
    rig.orientation = compose(
      axis([0, 1, 0], Math.atan2(-z, x)),
      axis([0, 0, 1], Math.atan2(y, Math.hypot(x, z))),
    );
  }
  for (const i of articulated) {
    const parent = parents[i],
      start = points[parent],
      end = points[i];
    if (start && end && distance(start, end) > 1e-6) {
      const v = sub(end, start),
        length = templateLengths[i];
      rig.lengths[i] = clamp(norm(v), length / 2, length * 2);
      aim(rig, i, add(skeleton(rig).p[parent], v));
    }
    // Axial twist moves the paired attachments without moving the joint.
    if (i === chest || i === neck) {
      const j = i === chest ? 11 : 7;
      if (points[j] && points[j + 1]) {
        const [x, , z] = rotate(
          inverse(skeleton(rig).q[i]),
          sub(points[j]!, points[j + 1]!),
        );
        if (Math.hypot(x, z) > 1e-6)
          rig.rotations[i] = compose(
            rig.rotations[i],
            axis([0, 1, 0], Math.atan2(-z, x)),
          );
      }
    }
  }
  return left !== undefined;
}

// In camera space, for a joint offset p and unit-depth image ray u,
// root.xy = u.xy * D - (p.xy + u.xy * p.z). This also works for a
// cropped face, where the observed points can be far in front of the hips.
function rootFit(rig: FigureRig, samples: Sample[], initial: boolean) {
  const offsets = landmarks(rig).map((p) => sub(p, rig.root));
  const rows = samples.map(({ i, ray, weight }) => ({
    i,
    ray,
    weight,
    shift: add(offsets[i], mul(ray, offsets[i][2])),
  }));
  let depth = -rig.root[2];
  if (initial) {
    let widest = 1e-6;
    for (const [k, a] of rows.entries())
      for (const b of rows.slice(k + 1)) {
        const delta = sub(a.ray, b.ray),
          span = norm(delta);
        if (span <= widest) continue;
        const d = norm(sub(a.shift, b.shift)) / span;
        if (d > 0) {
          widest = span;
          depth = d;
        }
      }
  }
  const total = rows.reduce((n, r) => n + r.weight, 0);
  const mean = (key: "ray" | "shift") =>
    rows.reduce<V>((v, r) => add(v, mul(r[key], r.weight / total)), [0, 0, 0]);
  const ray = mean("ray"),
    shift = mean("shift");
  if (!initial) {
    let numerator = 0,
      denominator = 0;
    for (const row of rows) {
      const diff = sub(row.ray, ray);
      numerator += row.weight * dot(diff, sub(row.shift, shift));
      denominator += row.weight * dot(diff, diff);
    }
    if (denominator > 1e-9 && numerator > 0) depth = numerator / denominator;
  }
  const z = rows.map(({ i }) => offsets[i][2]);
  depth = clamp(
    depth,
    Math.max(0.05, Math.max(...z) + 2 * near),
    Math.min(far, Math.min(...z) + far - near),
  );
  const [x, y] = sub(mul(ray, depth), shift);
  rig.root = [clamp(x, -100, 100), clamp(y, -100, 100), -depth];
}

// Intersect the ray through each reliable image sample with the fixed
// length sphere about its parent. Either depth may be plausible. Score
// both segments together so a hand can disambiguate the elbow's depth.
function fitImageLimb(
  rig: FigureRig,
  end: number,
  samples: Sample[],
  objective: () => number,
  best: number,
) {
  function targets(i: number) {
    const sample = samples.find((s) => s.i === i);
    if (
      !sample ||
      (sample.world && samples.some((s) => s.i === parents[i] && s.world))
    )
      return [];
    const p = landmarks(rig);
    const { ray } = sample,
      origin = p[parents[i]],
      direction = unit(ray);
    const nearest = dot(direction, origin);
    const d2 =
      rig.lengths[i] ** 2 - norm(sub(origin, mul(direction, nearest))) ** 2;
    if (d2 <= 0) return [mul(ray, -p[i][2])];
    const d = Math.sqrt(d2);
    return [nearest - d, nearest + d]
      .filter((t) => t > near)
      .map((t) => mul(direction, t));
  }
  const middle = end - 2,
    original = rig.rotations[end],
    initial = rig.rotations[middle];
  let upper = rig.rotations[middle],
    lower = original;
  for (const a of [undefined, ...targets(middle)]) {
    rig.rotations[middle] = initial;
    if (a) aim(rig, middle, a);
    for (const b of [undefined, ...targets(end)]) {
      rig.rotations[end] = original;
      if (b) aim(rig, end, b);
      const score = objective();
      if (score < best) {
        upper = rig.rotations[middle];
        lower = rig.rotations[end];
        best = score;
      }
    }
    rig.rotations[end] = original;
  }
  rig.rotations[middle] = upper;
  rig.rotations[end] = lower;
  return best;
}

function extendExits(rig: FigureRig, observations: (Observation | null)[]) {
  for (const end of limbs) {
    const start = observations[end - 4],
      middle = observations[end - 2];
    if (
      !start ||
      !middle ||
      start.confidence < 0.5 ||
      middle.confidence < 0.5 ||
      observations.some(
        (sample, i) =>
          (i === end || parents[i] === end) && (sample?.confidence ?? 0) >= 0.5,
      )
    )
      continue;
    // Only extrapolate an actual edge crossing. Missing evidence inside
    // the photo could be an occlusion instead.
    const leaving = (a: number, b: number) =>
      (b <= 0 && b < a) || (b >= 1 && b > a);
    if (!leaving(start.x, middle.x) && !leaving(start.y, middle.y)) continue;
    const p = landmarks(rig);
    const target = add(
      p[end - 2],
      mul(unit(sub(p[end - 2], p[end - 4])), rig.lengths[end]),
    );
    rig.rotations = solveLimb(rig, end, target).rig.rotations;
  }
}

export function fitRig(
  observations: (Observation | null)[],
  width: number,
  height: number,
) {
  const rig = neutralRig(),
    photoCrop = square(width, height);
  const view = projection(
    { camera: { mode: "photo" }, width, height, photoCrop },
    512,
  );
  const samples: Sample[] = [];
  observations.forEach((o, i) => {
    if (!o) return;
    const slot = rig.slots[i];
    slot.observation = o;
    slot.confidence = o.confidence;
    if (o.confidence < 0.5) return;
    const ray = view.world(
      o.x * width * view.scale + view.offsetX,
      o.y * height * view.scale + view.offsetY,
      1,
    );
    // Guard intermediate arithmetic for extreme but finite detector values.
    if (!(norm(ray) < 1e6)) return;
    slot.provenance = "detected";
    // Detector Y points down and negative Z is towards the camera.
    const world: V | undefined =
      o.world && norm(o.world) < 100
        ? [o.world[0], -o.world[1], -o.world[2]]
        : undefined;
    samples.push({ i, ray, weight: o.confidence, world });
  });
  if (!samples.length) return { rig, residual: 0 };
  const measuredFacing = initializeBones(rig, samples);
  // Moving arms must not bias the torso depth or initial facing.
  const torso = samples.filter(({ i }) => i <= 12 || i === 23 || i === 24);
  const anchors = torso.length ? torso : samples;
  rootFit(rig, anchors, true);
  function error(rows = samples, candidate = rig) {
    const points = landmarks(candidate);
    let sum = 0,
      total = 0;
    for (const { i, ray, weight } of rows) {
      const [x, y, z] = points[i];
      if (z > -near || z < -far) return Infinity;
      sum += weight * ((x / -z - ray[0]) ** 2 + (y / -z - ray[1]) ** 2);
      total += weight;
    }
    return (sum * view.f ** 2) / total;
  }
  if (!measuredFacing && error(anchors) > 0.01) {
    // Resolve the front/back ambiguity before local refinement. Search a
    // bounded set of yaw angles, refitting translation for each hypothesis.
    let best = error(anchors),
      facing = rig.orientation,
      root = rig.root;
    for (const [step, count] of [
      [Math.PI / 12, 12],
      [Math.PI / 72, 3],
      [Math.PI / 432, 3],
    ]) {
      const center = facing;
      for (let i = -count; i <= count; i++) {
        if (!i) continue;
        rig.orientation = compose(center, axis([0, 1, 0], i * step));
        rig.root = root;
        rootFit(rig, anchors, true);
        const score = error(anchors);
        if (score < best) {
          best = score;
          facing = rig.orientation;
          root = rig.root;
        }
      }
    }
    rig.orientation = facing;
    rig.root = root;
  }
  const prior = structuredClone(rig);
  // A measured direction carries a stronger prior than a default stance.
  const measured = new Set(samples.filter((s) => s.world).map((s) => s.i));
  if (measuredFacing) measured.add(pelvis);
  if (measured.has(11) && measured.has(12)) measured.add(chest);
  if (measured.has(7) && measured.has(8)) measured.add(neck);
  // Coordinate descent from measured world directions, or the adult
  // template where absent. Small angle priors regularize ambiguous depths.
  function objective() {
    let penalty = 0;
    for (const i of variables) {
      const q = i === pelvis ? rig.orientation : rig.rotations[i];
      const base = i === pelvis ? prior.orientation : prior.rotations[i];
      const cosine = q.reduce((s, x, j) => s + x * base[j], 0);
      penalty +=
        Math.max(0, 1 - cosine * cosine) * (measured.has(i) ? 64 : 0.25);
    }
    return error() + penalty;
  }
  let best = objective();
  const improveRoot = () => {
    const old = rig.root;
    rootFit(rig, samples, false);
    const score = objective();
    if (score < best) best = score;
    else rig.root = old;
  };
  if (best > 0.01) {
    for (const end of limbs)
      best = fitImageLimb(rig, end, samples, objective, best);
    const axes: V[] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    for (const step of [
      0.32, 0.2, 0.12, 0.08, 0.05, 0.03, 0.02, 0.01, 0.005, 0.002,
    ]) {
      improveRoot();
      for (const i of variables)
        for (const direction of axes) {
          const old = i === pelvis ? rig.orientation : rig.rotations[i];
          let chosen = old;
          for (const sign of [-1, 1]) {
            const q = compose(axis(direction, step * sign), old);
            if (i === pelvis) rig.orientation = q;
            else rig.rotations[i] = q;
            const score = objective();
            if (score < best) {
              best = score;
              chosen = q;
            }
          }
          if (i === pelvis) rig.orientation = chosen;
          else rig.rotations[i] = chosen;
        }
    }
    improveRoot();
  }
  // Detector world coordinates supply depth, but projected distances in
  // the source image are stronger evidence for this person's proportions.
  const points = skeleton(rig).p;
  const pins = new Map<number, V>();
  for (const { i, ray } of samples) {
    if (points[i][2] >= -near) continue;
    const target = mul(ray, -points[i][2]);
    if (i === 0) pins.set(neck, add(points[neck], sub(target, points[0])));
    else if (articulated.includes(i)) pins.set(i, target);
  }
  if (pins.size) {
    const fitted = fitPins(rig, pins).rig;
    if (error(samples, fitted) < error()) Object.assign(rig, fitted);
  }
  extendExits(rig, observations);
  return { rig, residual: Math.sqrt(error()) };
}

export type PhotoPin = { i: number; x: number; y: number };
export const pinOrder = [11, 12, 23, 24, 0, 15, 16, 27, 28, 13, 14, 25, 26];

// With no detector or previous edits to supply facing, align the template
// to the marked torso before extrapolating the head and limbs.
function orientMannequin(rig: FigureRig, pins: PhotoPin[]) {
  if (rig.slots.some((s) => s.provenance !== "estimated")) return rig;
  const at = (i: number) => pins.find((p) => p.i === i);
  const a = at(11),
    b = at(12),
    c = at(23),
    d = at(24);
  if (!a || !b || !c || !d) return rig;
  const upX = a.x + b.x - c.x - d.x,
    upY = c.y + d.y - a.y - b.y;
  if (Math.hypot(upX, upY) < 1e-6) return rig;
  const leftX = a.x - b.x + c.x - d.x,
    leftY = b.y - a.y + d.y - c.y;
  const back = leftX * upY - leftY * upX < 0;
  const roll = axis([0, 0, 1], Math.atan2(-upX, upY));
  return {
    ...rig,
    orientation: compose(roll, axis([0, 1, 0], back ? Math.PI : 0)),
  };
}

// Work in the uncropped photo. Estimate apparent size from the median
// pairwise ratio, keeping the detector's relative depth between joints.
export function guidePhoto(
  rig: FigureRig,
  width: number,
  height: number,
  pins: PhotoPin[],
) {
  const size = Math.max(width, height);
  const view = projection(
    {
      width,
      height,
      camera: { mode: "photo" },
      photoCrop: { size, left: 0, top: 0 },
    },
    size,
  );
  rig = orientMannequin(rig, pins);
  const points = skeleton(rig).p;
  const pixels = points.map(view.screen);
  if (!pins.length) return { rig, pixels, missed: [] };
  // Corrections from earlier sessions are anchors too. A new mark for
  // the same joint supersedes the old one.
  const priorPins = pinOrder
    .filter(
      (i) =>
        rig.slots[i].provenance === "edited" &&
        !pixels[i].clipped &&
        !pins.some((p) => p.i === i),
    )
    .map((i) => ({ i, x: pixels[i].x, y: pixels[i].y }));
  const anchors = [...pins, ...priorPins];
  const ratios: number[] = [];
  for (const [k, a] of anchors.entries())
    for (const b of anchors.slice(k + 1)) {
      const u = pixels[a.i],
        v = pixels[b.i];
      const prior = Math.hypot(u.x - v.x, u.y - v.y);
      if (prior > 1e-6) ratios.push(Math.hypot(a.x - b.x, a.y - b.y) / prior);
    }
  ratios.sort((a, b) => a - b);
  const scale = clamp(ratios[Math.floor(ratios.length / 2)] ?? 1, 0.02, 50);
  const depthShift = clamp(
    -rig.root[2] * (1 / scale - 1),
    2 * near + Math.max(...points.map((p) => p[2])),
    far + Math.min(...points.map((p) => p[2])),
  );
  const targets = new Map<number, V>();
  for (const i of pinOrder) {
    const p = pixels[i],
      pin = anchors.find((a) => a.i === i);
    // Interpolate local corrections. Reliable unmarked detections can
    // resist distant corrections more than missing joints on a mannequin.
    let x = 0,
      y = 0,
      total = 0;
    for (const a of anchors) {
      const origin = pixels[a.i];
      const dx = (p.x - origin.x) * scale,
        dy = (p.y - origin.y) * scale;
      const w = 1 / (1 + dx * dx + dy * dy);
      total += w;
      x += w * (a.x + dx);
      y += w * (a.y + dy);
    }
    const slot = rig.slots[i];
    const obs = slot.observation;
    const measured =
      slot.provenance === "detected" &&
      obs &&
      obs.confidence >= 0.5 &&
      Math.abs(obs.x) < 2 &&
      Math.abs(obs.y) < 2
        ? obs
        : undefined;
    const keep = measured ? measured.confidence * 0.8 : 0;
    const depth = clamp(p.depth + depthShift, near, far);
    const v = view.world(
      pin?.x ?? (measured?.x ?? 0) * width * keep + (x / total) * (1 - keep),
      pin?.y ?? (measured?.y ?? 0) * height * keep + (y / total) * (1 - keep),
      depth,
    );
    if (i === 0) targets.set(neck, add(points[neck], sub(v, points[0])));
    else targets.set(i, v);
  }
  const fitted = fitPins(rig, targets).rig;
  for (const { i } of pins) {
    fitted.slots[i].provenance = "edited";
    for (let j = i; j < 33; j = parents[j]) fitted.slots[j].hidden = false;
  }
  const result = landmarks(fitted).map(view.screen);
  const missed = anchors.filter(
    ({ i, x, y }) =>
      Math.hypot(result[i].x - x, result[i].y - y) > size * 0.005,
  );
  return { rig: fitted, pixels: result, missed };
}
