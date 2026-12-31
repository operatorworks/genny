import type { Board, PoseScene } from "@genny/contracts";
import {
  distance,
  landmarks,
  contactLimits,
  type Surface,
} from "@genny/pose3d";

export function contacts(
  scene: PoseScene,
  targets: Board["targets"],
  evidence: (Surface | undefined)[][],
  side: number,
) {
  const result: Board["contacts"] = [];
  const world = scene.figures.map((f) => landmarks(f.rig));
  const wrists = [15, 16] as const;
  for (const [i, a] of targets.entries())
    for (const wrist of wrists) {
      const p = a.points[wrist];
      if (!p) continue;
      for (const [j, b] of targets.entries())
        for (const joint of [15, 16, 11, 12] as const) {
          const clasp = joint >= 15;
          if (i === j || (clasp && j < i)) continue;
          const q = b.points[joint];
          const { pixels, reach } = contactLimits(
            clasp ? "clasp" : "shoulder",
            side,
            scene.figures[i].rig.scale,
            scene.figures[j].rig.scale,
          );
          if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > pixels) continue;
          if (distance(world[i][wrist], world[j][joint]) > reach) continue;
          const first = { figureId: a.figureId, joint: wrist },
            second = { figureId: b.figureId, joint };
          const hits = [evidence[i][wrist], evidence[j][joint]];
          // Both anchor pixels must belong to the contact, and at least one must
          // actually show hand skin. A foreground prop or bystander vetoes it.
          const incident = hits.map((surface) =>
            [first, second].find(
              (endpoint) =>
                surface?.owner === endpoint.figureId &&
                surface.joints.includes(endpoint.joint),
            ),
          );
          if (!incident[0] || !incident[1]) continue;
          const visible = incident.find(
            (endpoint, n) =>
              endpoint && endpoint.joint >= 15 && hits[n]?.part === "hand",
          );
          if (visible)
            result.push({
              kind: clasp ? "clasp" : "shoulder",
              a: first,
              b: second,
              visible,
            });
        }
    }
  return result;
}
