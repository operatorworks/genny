import {
  Mapped,
  type PoseScene,
  type PoseDraft,
  type Extraction,
  chest,
  pelvis,
  neck,
  type FigureRig,
  type Quat,
  type ShotCamera,
  type CustomCamera,
} from "@genny/contracts";
import {
  near,
  far,
  contactLimits,
  neutralRig,
  square,
  fitRig,
  fitPins,
  pinOrder,
  solveLimb,
  skeleton,
  parents,
  inverse,
  align,
  norm,
  axis,
  compose,
  projection,
  add,
  sub,
  mul,
  clamp,
  landmarks,
  type View,
  type V,
  projectScene,
  distance,
} from "@genny/pose3d";

export type Figure = PoseScene["figures"][number];
export const labels = ["A", "B", "C"] as const;
export const names =
  "Nose|Left inner eye|Left eye|Left outer eye|Right inner eye|Right eye|Right outer eye|Left ear|Right ear|Left mouth|Right mouth|Left shoulder|Right shoulder|Left elbow|Right elbow|Left wrist|Right wrist|Left little finger|Right little finger|Left index|Right index|Left thumb|Right thumb|Left hip|Right hip|Left knee|Right knee|Left ankle|Right ankle|Left heel|Right heel|Left foot|Right foot".split(
    "|",
  );

export type SceneEdit = Partial<
  Pick<
    PoseScene,
    "objects" | "camera" | "figures" | "expectedCount" | "photoCrop"
  >
>;
export function editScene(scene: PoseScene, patch: SceneEdit): PoseScene {
  const { camera, photoCrop, ...common } = patch;
  if ("objects" in common && !common.objects?.length) {
    const next = { ...scene };
    delete next.objects;
    delete common.objects;
    scene = next;
  }
  if (scene.photoCrop)
    return {
      ...scene,
      ...common,
      camera: camera ?? scene.camera,
      photoCrop: photoCrop ?? scene.photoCrop,
    };
  // Undo can replace the photo before a pending gesture is cancelled.
  if (photoCrop || camera?.mode === "photo") return scene;
  return { ...scene, ...common, camera: camera ?? scene.camera };
}
export const initialCamera = (): CustomCamera => ({
  mode: "custom",
  position: [0, 0, 0],
  orientation: [0, 0, 0, 1],
  fov: 45,
});
export function template(
  label: Figure["label"],
  view: View = { camera: initialCamera(), width: 512, height: 512 },
  x = 0.5,
  anchor = -1,
): Figure {
  const rig = neutralRig();
  const lens = projection(view, 512);
  const point = pivot(rig, anchor);
  rig.root = add(
    rig.root,
    sub(lens.world(x * 512, anchor < 0 ? 240 : 256, 2.4), point),
  ).map((v) => clamp(v, -100, 100)) as V;
  return { id: crypto.randomUUID(), label, rig };
}
export function scratch(): PoseDraft {
  return {
    scene: {
      version: 2,
      width: 512,
      height: 512,
      origin: { kind: "manual" },
      camera: initialCamera(),
      figures: [template("A")],
    },
    bindings: [],
  };
}
export function detected(
  e: Extraction,
  expectedCount?: number,
  warnings: string[] = [],
): PoseDraft {
  if (e.candidates.length > 3) throw Error("Remove extra candidates first.");
  const { width, height, origin } = e;
  return {
    scene: {
      version: 2,
      width,
      height,
      origin,
      expectedCount,
      photoCrop: square(width, height),
      camera: { mode: "photo" },
      figures: e.candidates.map(({ id, joints }, i) => {
        const { rig, residual } = fitRig(joints, width, height);
        if (residual > 12)
          warnings.push(
            "Check figure " +
              labels[i] +
              " against the photo. The estimated pose differs from detected joints.",
          );
        return { id, label: labels[i], rig };
      }),
    },
    bindings: [],
  };
}
export function assign(m: PoseDraft, id: string, asset?: string): PoseDraft {
  const current = m.bindings.find((b) => b.figureId === id),
    other = m.bindings.find((b) => b.characterAssetId === asset);
  if (current && current === other) return m;
  const bindings = m.bindings.filter((b) => b !== current && b !== other);
  if (asset) bindings.push({ ...other, figureId: id, characterAssetId: asset });
  if (current && other) bindings.push({ ...current, figureId: other.figureId });
  return { ...m, bindings };
}

export function limbEnd(index: number) {
  if (index >= 13 && index <= 22) return index % 2 ? 15 : 16;
  if (index >= 25 && index <= 32) return index % 2 ? 27 : 28;
}
export function pivot(rig: FigureRig, index: number) {
  return index < 0 ? rig.root : landmarks(rig)[index];
}
export function move(
  rig: FigureRig,
  index: number,
  view: View,
  dx: number,
  dy: number,
  dz = 0,
  grabDepth?: number,
  fit = false,
) {
  if (!Number.isInteger(index) || index < -1 || index >= names.length)
    throw new RangeError("Invalid landmark");
  const lens = projection(view, 512),
    depth = index === -1 ? grabDepth : undefined,
    origin =
      depth === undefined ? pivot(rig, index) : lens.world(256, 256, depth),
    p =
      depth === undefined
        ? lens.screen(lens.camera(origin))
        : { x: 256, y: 256, depth, clipped: false };
  if (p.clipped) return { rig, unreachable: true };
  const target = lens.world(p.x + dx, p.y + dy, clamp(p.depth + dz, near, far)),
    delta = sub(target, origin);
  if (fit && pinOrder.includes(index)) {
    if (norm(delta) < 1e-9) return { rig, unreachable: false };
    const points = skeleton(rig).p;
    const pins = new Map(points.entries());
    // Keep the last reachable point instead of dragging adjacent landmarks
    // along when one segment runs out of length.
    let lo = 0,
      hi = 1,
      next = rig;
    for (let n = 0; n < 13; n++) {
      const t = n === 0 ? 1 : (lo + hi) / 2;
      pins.set(index, add(origin, mul(delta, t)));
      if (index === 0) {
        // The nose locates the head, as it does in the photo overlay.
        for (let i = 0; i <= 10; i++)
          pins.set(i, add(points[i], mul(delta, t)));
        pins.set(neck, add(points[neck], mul(delta, t)));
      }
      for (const center of [pelvis, chest])
        pins.set(
          center,
          parents[index] === center
            ? add(points[center], mul(delta, t / 2))
            : points[center],
        );
      const result = fitPins(rig, pins);
      if (result.constrained) hi = t;
      else {
        lo = t;
        next = result.rig;
        if (t === 1) break;
      }
    }
    if (next !== rig) next.slots[index].provenance = "edited";
    return { rig: next, unreachable: lo < 1 };
  }
  const end = limbEnd(index);
  if (end !== undefined && (index === end || index === end - 2)) {
    const wrist = pivot(rig, end);
    return index === end - 2
      ? solveLimb(rig, end, wrist, 0, target)
      : solveLimb(rig, end, add(wrist, delta));
  }
  const next = structuredClone(rig);
  if (index !== -1) {
    const { p, q } = skeleton(rig),
      parent = parents[index],
      from = sub(origin, p[parent]),
      to = sub(target, p[parent]);
    if (norm(from) < 1e-9 || norm(to) < 1e-9) return { rig, unreachable: true };
    const local = compose(
      inverse(q[parent]),
      compose(align(from, to), q[parent]),
    );
    for (const [i, slot] of next.slots.entries()) {
      if (
        i !== index &&
        !(parents[i] === parent && (index <= 10 || end !== undefined))
      )
        continue;
      next.rotations[i] = compose(local, rig.rotations[i]);
      slot.provenance = "edited";
    }
    const traveled = distance(origin, pivot(next, index));
    if (traveled < 1e-9) return { rig, unreachable: norm(delta) > 0 };
    return {
      rig: next,
      unreachable: traveled < norm(delta) * 0.1,
    };
  }
  next.root = add(rig.root, delta);
  if (next.root.some((v) => Math.abs(v) > 100))
    return { rig, unreachable: true };

  return { rig: next, unreachable: false };
}
// Change distance and physical scale by the same factor to preserve the shot.
export function layer(rig: FigureRig, camera: ShotCamera, factor: number) {
  const eye: V = camera.mode === "photo" ? [0, 0, 0] : camera.position;
  return scaledAround(rig, eye, factor);
}
export function turn(
  rig: FigureRig,
  part: "Facing" | "Chest" | "Head",
  angle: number,
  vertical = false,
) {
  const next = structuredClone(rig);
  const rotation: Quat = axis(vertical ? [1, 0, 0] : [0, 1, 0], angle);
  if (part === "Facing") next.orientation = compose(rotation, next.orientation);
  else {
    const i = part === "Chest" ? chest : neck;
    next.rotations[i] = compose(next.rotations[i], rotation);
  }
  return next;
}
export function separatedHands(scene: PoseScene) {
  const projections = projectScene(scene);
  const wrists = scene.figures
    .flatMap(({ rig }, i) =>
      [15, 16].map((index) => ({
        i,
        scale: rig.scale,
        point: pivot(rig, index),
        p: projections[i].points[index],
      })),
    )
    .filter(({ p }) => !p.hidden && !p.outside);
  return wrists.some((a, i) =>
    wrists.slice(i + 1).some((b) => {
      if (a.i === b.i) return false;
      const { pixels, reach } = contactLimits("clasp", 512, a.scale, b.scale);
      return (
        Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) <= pixels &&
        distance(a.point, b.point) > reach
      );
    }),
  );
}
export type History = { now: PoseDraft; past: PoseDraft[] };
export function transition(h: History, next: PoseDraft): History {
  if (next === h.now) return h;
  return { now: next, past: [...h.past.slice(-39), h.now] };
}

// Binding order follows the last swap in the editor, but assignment identity is by figure.
export function equivalent(a: Mapped, b: Mapped) {
  function key(m: Mapped) {
    const parsed = Mapped.parse(m);
    parsed.bindings.sort((a, b) => a.figureId.localeCompare(b.figureId));
    for (const binding of parsed.bindings)
      if (!Object.values(binding.overrides ?? {}).some(Boolean))
        delete binding.overrides;
    // Ignore transform roundoff after inverse edits. The server still uses
    // the exact approved scene, which the editor retains when equivalent.
    for (const o of parsed.scene.objects ?? [])
      for (const p of o.parts)
        for (const v of [p.position, p.orientation, p.size])
          v.forEach((n, i) => {
            v[i] = Number(n.toFixed(12));
          });
    return JSON.stringify(parsed);
  }
  return key(a) === key(b);
}

export function resizeRig(rig: FigureRig, index: number, factor: number) {
  return scaledAround(rig, pivot(rig, index), factor);
}
function scaledAround(rig: FigureRig, point: V, factor: number) {
  const scale = clamp(rig.scale * factor, 0.1, 5);
  const root = add(point, mul(sub(rig.root, point), scale / rig.scale));
  return root.some((n) => Math.abs(n) > 100) || rig.scale === scale
    ? rig
    : { ...rig, scale, root };
}
