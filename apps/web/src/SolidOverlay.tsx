import type { PoseScene } from "@genny/contracts";
import {
  projection,
  buildSolid,
  axes,
  rotate,
  add,
  mul,
  swatches,
  type V,
} from "@genny/pose3d";
import { target } from "./poseObjects.js";

export function SolidOverlay({
  view,
  id,
  fallback,
}: {
  view: PoseScene;
  id: string;
  fallback: boolean;
}) {
  const lens = projection(view, 512),
    active = target(view, id);
  const screen = (v: V) => lens.screen(lens.camera(v));
  const p = active && screen(active.point);
  return (
    <>
      {view.objects?.map((o, i) =>
        o.parts.map((part) => {
          const selected = part.id === id || o.id === id;
          if (!selected && !fallback) return null;
          const mesh = buildSolid(part),
            points = mesh.vertices.map((v) => screen(v.position));
          const path = mesh.triangles
            .filter((face) => face.every((j) => !points[j].clipped))
            .map(
              (face) =>
                "M" +
                face.map((j) => points[j].x + "," + points[j].y).join("L") +
                "Z",
            )
            .join("");
          return (
            <path
              key={part.id}
              pointerEvents="none"
              d={path}
              fill="none"
              stroke={swatches[i][1]}
              strokeWidth={selected ? 1.5 : 1}
              opacity={fallback ? 0.8 : 0.38}
            />
          );
        }),
      )}
      {active && p && !p.outside && (
        <g>
          {active.part &&
            axes.map((a, i) => {
              const end = screen(
                add(
                  active.point,
                  mul(
                    rotate(active.part!.orientation, a),
                    (p.depth * 48) / lens.f,
                  ),
                ),
              );
              return (
                <g
                  key={i}
                  pointerEvents="none"
                  color={["#ff806e", "#83ed93", "#75baff"][i]}
                >
                  <line
                    x1={p.x}
                    y1={p.y}
                    x2={end.x}
                    y2={end.y}
                    stroke="currentColor"
                    strokeWidth={3}
                  />
                  <text x={end.x} y={end.y} fill="currentColor">
                    {"XYZ"[i]}
                  </text>
                </g>
              );
            })}
          <text
            x={p.x}
            y={p.y - 22}
            textAnchor="middle"
            stroke="#111"
            strokeWidth="3"
            paintOrder="stroke"
            fill="white"
            pointerEvents="none"
          >
            {active.part?.name ?? active.object.label}
          </text>
          <circle
            data-solid={id}
            cx={p.x}
            cy={p.y}
            r={15}
            stroke="white"
            strokeWidth={3}
            fill="#172239"
          />
        </g>
      )}
    </>
  );
}
