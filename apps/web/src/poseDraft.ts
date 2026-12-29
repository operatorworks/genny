import type { Mapped, PoseScene, Extraction } from "@genny/contracts";
export type Figure = PoseScene["figures"][number];
export const labels = ["A", "B", "C"] as const;
export const names =
  "Nose|Left inner eye|Left eye|Left outer eye|Right inner eye|Right eye|Right outer eye|Left ear|Right ear|Left mouth|Right mouth|Left shoulder|Right shoulder|Left elbow|Right elbow|Left wrist|Right wrist|Left little finger|Right little finger|Left index|Right index|Left thumb|Right thumb|Left hip|Right hip|Left knee|Right knee|Left ankle|Right ankle|Left heel|Right heel|Left foot|Right foot".split(
    "|",
  );
export function template(label: Figure["label"], x = 0.5): Figure {
  const positions: Record<number, number[]> = {
    0: [0, 0.13],
    11: [0.08, 0.25],
    12: [-0.08, 0.25],
    13: [0.12, 0.39],
    14: [-0.12, 0.39],
    15: [0.14, 0.53],
    16: [-0.14, 0.53],
    23: [0.06, 0.53],
    24: [-0.06, 0.53],
    25: [0.07, 0.72],
    26: [-0.07, 0.72],
    27: [0.08, 0.91],
    28: [-0.08, 0.91],
  };
  return {
    id: crypto.randomUUID(),
    label,
    joints: names.map((_, i) =>
      positions[i]
        ? {
            x: x + positions[i][0],
            y: positions[i][1],
            confidence: 1,
            visible: true,
            edited: true,
          }
        : null,
    ),
  };
}
export function scratch(): Mapped {
  const f = template("A");
  return {
    scene: {
      version: 1,
      fit: "contain",
      width: 512,
      height: 512,
      origin: { kind: "manual" },
      figures: [f],
      order: [f.id],
    },
    bindings: [],
  };
}
export function detected(e: Extraction, expectedCount?: number): Mapped {
  if (e.candidates.length > 3) throw Error("Remove extra candidates first.");
  return {
    scene: {
      version: 1,
      fit: "contain",
      width: e.width,
      height: e.height,
      origin: e.origin,
      expectedCount,
      figures: e.candidates.map((f, i) => ({ ...f, label: labels[i] })),
      order: e.candidates.map((f) => f.id),
    },
    bindings: [],
  };
}
export function assign(m: Mapped, id: string, asset?: string): Mapped {
  const current = m.bindings.find((b) => b.figureId === id),
    other = m.bindings.find((b) => b.characterAssetId === asset);
  if (current && current === other) return m;
  const bindings = m.bindings.filter((b) => b !== current && b !== other);
  if (asset) bindings.push({ ...other, figureId: id, characterAssetId: asset });
  if (current && other) bindings.push({ ...current, figureId: other.figureId });
  return { ...m, bindings };
}
export function move(f: Figure, index: number, dx: number, dy: number): Figure {
  const affected = f.joints.filter(
    (p, i) => p && (index === -1 || i === index),
  );
  for (const p of affected)
    if (p) {
      dx = Math.max(-p.x, Math.min(1 - p.x, dx));
      dy = Math.max(-p.y, Math.min(1 - p.y, dy));
    }
  return {
    ...f,
    joints: f.joints.map((p, i) =>
      p && (index === -1 || i === index)
        ? { ...p, x: p.x + dx, y: p.y + dy, edited: true }
        : p,
    ),
  };
}
export type History = { now: Mapped; past: Mapped[] };
export function transition(h: History, next: Mapped, record = true): History {
  return { now: next, past: record ? [...h.past.slice(-39), h.now] : h.past };
}
