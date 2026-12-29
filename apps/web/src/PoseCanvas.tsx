import { bones, imageUrl, type Mapped } from "@genny/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { move, names, type Figure } from "./poseDraft.js";
export const colors = { A: "#64e5ff", B: "#ffc068", C: "#ed9aff" };
export function PoseCanvas({
  scene,
  selected,
  select,
  joint,
  choose,
  change,
  drop,
}: {
  scene: Mapped["scene"];
  selected: string;
  select: (id: string) => void;
  joint: number;
  choose: (n: number) => void;
  change: (f: Figure, record?: boolean) => void;
  drop: (id: string, asset: string) => void;
}) {
  const { width: w, height: h, origin } = scene;
  const [zoom, setZoom] = useState(1),
    [opacity, fade] = useState(0.75),
    [lines, toggle] = useState(true);
  const svg = useRef<SVGSVGElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // With the tray below the image, adding a person can leave the new pose offscreen.
    if (scene.figures.length > 1 && matchMedia("(max-width: 760px)").matches)
      viewport.current?.scrollIntoView({ block: "center" });
  }, [scene.figures.length]);
  const drag = useRef<{
    f: Figure;
    index: number;
    start: DOMPoint;
    first: boolean;
    pointer: number;
  } | null>(null);
  function local(x: number, y: number) {
    return new DOMPoint(x, y).matrixTransform(
      svg.current!.getScreenCTM()!.inverse(),
    );
  }
  const unit = Math.max(w, h) / 512;
  return (
    <div className="pose-work">
      <div className="pose-scroll" ref={viewport}>
        <svg
          ref={svg}
          viewBox={`0 0 ${w} ${h}`}
          style={{
            width: `min(${zoom * 100}%, var(--pose-height) * ${(zoom * w) / h})`,
          }}
          aria-label="Pose canvas"
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
            const p = local(e.clientX, e.clientY);
            change(
              move(d.f, d.index, (p.x - d.start.x) / w, (p.y - d.start.y) / h),
              d.first,
            );
            d.first = false;
          }}
          onLostPointerCapture={() => (drag.current = null)}
        >
          {origin.kind === "photo" && (
            <image
              href={imageUrl(origin.assetId)}
              width={w}
              height={h}
              opacity={opacity}
            />
          )}
          {scene.order.map((id) => {
            const f = scene.figures.find((x) => x.id === id)!;
            const anchor = f.joints[11] ?? f.joints.find((p) => p?.visible);
            function start(e: React.PointerEvent, index: number) {
              if (!e.isPrimary) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              select(id);
              choose(index);
              drag.current = {
                f,
                index,
                first: true,
                pointer: e.pointerId,
                start: local(e.clientX, e.clientY),
              };
            }
            return (
              <g
                key={id}
                stroke={colors[f.label]}
                fill={colors[f.label]}
                opacity={id === selected ? 1 : 0.8}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(id, e.dataTransfer.getData("text/plain"));
                }}
              >
                {lines &&
                  bones.map(([a, b]) => {
                    const p = f.joints[a],
                      q = f.joints[b];
                    return (
                      p?.visible &&
                      q?.visible && (
                        <line
                          key={a + "-" + b}
                          x1={p.x * w}
                          y1={p.y * h}
                          x2={q.x * w}
                          y2={q.y * h}
                          strokeWidth={3 * unit}
                          onPointerDown={(e) => start(e, -1)}
                        />
                      )
                    );
                  })}
                {anchor && (
                  <text
                    x={Math.min(w - 18 * unit, anchor.x * w)}
                    y={Math.max(20 * unit, anchor.y * h - 12 * unit)}
                    fontSize={20 * unit}
                    fontWeight="bold"
                    stroke="#16232f"
                    onPointerDown={(e) => start(e, -1)}
                  >
                    {f.label}
                  </text>
                )}
                {f.joints.map(
                  (p, i) =>
                    p?.visible && (
                      <circle
                        key={i}
                        cx={p.x * w}
                        cy={p.y * h}
                        r={(id === selected && joint === i ? 8 : 5) * unit}
                        stroke="#152334"
                        strokeWidth={1.6 * unit}
                        fill={
                          p.confidence < 0.75 && !p.edited
                            ? "#ff635a"
                            : colors[f.label]
                        }
                        onPointerDown={(e) => start(e, i)}
                      >
                        <title>
                          {f.label} · {names[i]}
                        </title>
                      </circle>
                    ),
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="row">
        <label>
          Zoom
          <input
            type="range"
            min="1"
            max="4"
            step=".1"
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
        </label>
        {origin.kind === "photo" && (
          <label>
            Background
            <input
              type="range"
              min="0"
              max="1"
              step=".05"
              value={opacity}
              onChange={(e) => fade(+e.target.value)}
            />
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={lines}
            onChange={() => toggle(!lines)}
          />{" "}
          Bones
        </label>
      </div>
      <small>
        Source {w} × {h} · Square output, centered fit. Drag a bone to move a
        figure. Red joints need review.
      </small>
    </div>
  );
}
