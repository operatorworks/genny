import type { SceneObject, SolidPart, Vec3 } from "@genny/contracts";
export function solid(
  shape: SolidPart["shape"] = "cube",
  position: Vec3 = [0.5, 0, -2.4],
): SceneObject {
  return {
    id: crypto.randomUUID(),
    label: shape,
    parts: [
      {
        id: crypto.randomUUID(),
        name: shape,
        shape,
        position,
        orientation: [0, 0, 0, 1],
        size: [0.2, 0.2, 0.2],
      },
    ],
  };
}
