import { neutralRig, projection, solveLimb } from "@genny/pose3d";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { PoseScene } from "@genny/contracts";
export function scene(width = 200, height = 100, count = 2) {
  const camera = {
    mode: "custom" as const,
    position: [0, 0, 0] as [number, number, number],
    orientation: [0, 0, 0, 1] as [number, number, number, number],
    fov: 45,
  };
  const view = projection({ camera, width, height }, 512);
  const figures = ["A", "B", "C"].slice(0, count).map((label, i) => {
    const rig = neutralRig();
    rig.root = view.world(((i + 0.5) * 512) / count, 256, 2.4);
    return { id: randomUUID(), label, rig };
  });
  return PoseScene.parse({
    version: 2,
    camera,
    width,
    height,
    origin: { kind: "manual" },
    figures,
  });
}
export function clasp(s: PoseScene, left: number, x: number, y: number) {
  const view = projection(s, 512);
  for (const i of [0, 1]) {
    const f = s.figures[left + i];
    f.rig = solveLimb(
      f.rig,
      15 + i,
      view.world(x, y, 2.32 + i * 0.035),
      0,
      view.world(x + (i ? 68 : -68), 190, 2.53),
    ).rig;
  }
}
export const portraits = () =>
  Promise.all(
    ["red", "green", "blue"].map((background) =>
      sharp({ create: { width: 48, height: 64, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
