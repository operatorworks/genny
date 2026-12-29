import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { PoseScene } from "@genny/contracts";
export function scene(width = 200, height = 100, count = 2) {
  const figures = ["A", "B", "C"].slice(0, count).map((label, i) => ({
    id: randomUUID(),
    label,
    joints: Array.from({ length: 33 }, (_, j) =>
      [11, 12, 13, 15, 23, 24].includes(j)
        ? {
            x: j === 15 ? 0.5 : (i + 0.4 + (j % 2) * 0.2) / count,
            y: j < 13 ? 0.2 : j < 23 ? 0.45 : 0.7,
            visible: true,
            edited: true,
            confidence: 1,
          }
        : null,
    ),
  }));
  return PoseScene.parse({
    version: 1,
    fit: "contain",
    width,
    height,
    origin: { kind: "manual" },
    figures,
    order: figures.map((f) => f.id),
  });
}
export const portraits = () =>
  Promise.all(
    ["red", "green", "blue"].map((background) =>
      sharp({ create: { width: 48, height: 64, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
