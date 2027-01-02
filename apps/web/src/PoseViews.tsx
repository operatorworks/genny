import { slide, target } from "./poseObjects.js";
import { SolidOverlay } from "./SolidOverlay.js";
import type { Flush } from "./ObjectControls.js";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointer,
} from "react";
import {
  imageUrl,
  ShotCamera,
  type PhotoCrop,
  type PoseScene,
} from "@genny/contracts";
import {
  project,
  depthOnSegment,
  projectScene,
  guides,
  clamp,
} from "@genny/pose3d";
import {
  editScene,
  type SceneEdit,
  initialCamera,
  fitsJoint,
  move,
  names,
  pivot,
} from "./poseDraft.js";
import type { Stage } from "./poseStage.js";
const moveLimit =
  "Keep the center 0.01–100 m in front of the camera and each part within ±100 m on every world axis.";
export const colors = { A: "#64e5ff", B: "#ffc068", C: "#ed9aff" };
type Props = {
  scene: PoseScene;
  objectId: string;
  flush: Flush;
  objectReport: (s: string) => void;
  selected: string;
  fitting: boolean;
  setFitting: (active: boolean) => void;
  mark?: () => void;
  lastJoint: number;
  joint: number;
  select: (id: string) => void;
  choose: (index: number) => void;
  update: (patch: SceneEdit) => void;
  drop: (id: string, asset: string) => void;
  limit: (v: boolean) => void;
};
type DragPatch =
  | { objects: NonNullable<PoseScene["objects"]> }
  | Pick<PoseScene, "figures">
  | { photoCrop: PhotoCrop };
type Drag = {
  pendingCrop?: PhotoCrop;
  source: PoseScene;
  pointer: number;
  last: PointerEvent;
  apply: (x: number, y: number) => DragPatch | undefined;
  next?: DragPatch;
};
const nav = [
  ["Orbit left", -0.2],
  ["Orbit right", 0.2],
  ["Orbit up", 0, -0.17],
  ["Orbit down", 0, 0.17],
  ["Pan left", 0, 0, 1, -0.08],
  ["Pan right", 0, 0, 1, 0.08],
  ["Pan up", 0, 0, 1, 0, 0.08],
  ["Pan down", 0, 0, 1, 0, -0.08],
  ["Zoom in", 0, 0, 0.8],
  ["Zoom out", 0, 0, 1.25],
] as const;

export function PoseViews({
  scene,
  objectId,
  flush,
  objectReport,
  selected,
  joint,
  fitting,
  setFitting,
  mark,
  lastJoint,
  select,
  choose,
  update,
  drop,
  limit,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null),
    shot = useRef<HTMLDivElement>(null),
    inspect = useRef<HTMLDivElement>(null);
  const [attempt, retry] = useState(0),
    [failed, fail] = useState(false);
  const [stage, setStage] = useState<Stage>();
  const [camera, setCamera] = useState(initialCamera);
  const [framing, frame] = useState(false),
    [preview, show] = useState<DragPatch>();
  const [photo, togglePhoto] = useState(true),
    [lines, toggleLines] = useState(true),
    [solid, toggleSolid] = useState(true);
  const [photoAlpha, fadePhoto] = useState(0.85),
    [lineAlpha, fadeLines] = useState(0.95),
    [solidAlpha, fadeSolid] = useState(0.8);
  const [field, edit] = useState<{
    key: keyof PhotoCrop;
    text: string;
    crop?: PhotoCrop;
  }>();
  const drag = useRef<Drag | null>(null);
  const s = preview
      ? editScene(scene, preview)
      : field?.crop
        ? editScene(scene, { photoCrop: field.crop })
        : scene,
    { width, height, origin, photoCrop: crop } = s;
  const inspecting = { ...s, camera };
  const photoUrl =
    origin.kind === "photo" && s.camera.mode === "photo"
      ? imageUrl(origin.assetId)
      : "";
  const cropping = !!photoUrl && framing;
  const current = s.figures.find((f) => f.id === selected);
  useEffect(() => {
    let cancelled = false,
      instance: Stage | undefined;
    import("./poseStage.js")
      .then(({ mountStage }) => {
        if (cancelled) return;
        instance = mountStage(
          canvas.current!,
          shot.current!,
          inspect.current!,
          setCamera,
          () => fail(true),
        );
        setStage(instance);
      })
      .catch(() => {
        if (!cancelled) fail(true);
      });
    return () => {
      cancelled = true;
      instance?.dispose();
    };
  }, [attempt]);
  useLayoutEffect(() => {
    stage?.update(s, cropping, solid, solidAlpha);
  }, [stage, s, cropping, solid, solidAlpha]);
  useEffect(() => {
    if (!photoUrl) frame(false);
  }, [photoUrl]);
  // A replacement, reset or undo during a pointer capture supersedes that drag.
  useLayoutEffect(() => {
    const d = drag.current;
    if (!d || d.source === scene) return;
    // Only the pending field commit can continue across a scene replacement.
    if (d.pendingCrop && d.pendingCrop === scene.photoCrop) {
      d.pendingCrop = undefined;
      d.source = scene;
    } else finish(false);
  }, [scene]);
  useEffect(() => {
    function cancel(e: KeyboardEvent) {
      if (e.key === "Escape" && drag.current) {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    }
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [stage]);
  function finish(commit: boolean) {
    const d = drag.current;
    drag.current = null;
    stage?.enable(true);
    show(undefined);
    if (commit && d?.next) update(d.next);
    else if (d && !commit) {
      limit(false);
      objectReport("");
    }
  }
  function begin(e: ReactPointer, apply: Drag["apply"], source = scene) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    stage?.enable(false);
    drag.current = {
      source,
      pendingCrop: field?.crop,
      pointer: e.pointerId,
      last: e.nativeEvent,
      apply,
    };
    // Touch drags may never blur the input. Commit its preview before motion.
    if (field && document.activeElement instanceof HTMLInputElement)
      document.activeElement.blur();
  }
  function handle(e: ReactPointer<SVGSVGElement>, view: PoseScene) {
    if (!e.isPrimary || e.button !== 0 || drag.current) return;
    const handle = (e.target as Element).closest("[data-solid]");
    if (handle && cropping) return;
    const source = flush();
    if (!source) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (handle) {
      const unit = 512 / e.currentTarget.getBoundingClientRect().width;
      const snapshot = { ...view, objects: source.objects };
      begin(
        e,
        (x, y) => {
          const objects = slide(
            snapshot,
            objectId,
            (x - e.clientX) * unit,
            (y - e.clientY) * unit,
          );
          objectReport(objects ? "" : moveLimit);
          return objects ? { objects } : undefined;
        },
        source,
      );
      return;
    }
    if (!lines || cropping || !lineAlpha) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const unit = 512 / rect.width;
    const target = (e.target as Element).closest<SVGElement>("[data-joint]");
    const hit =
      joint === -1
        ? target
          ? { id: target.dataset.id!, index: -1 }
          : undefined
        : projectScene(view)
            .flatMap(({ figureId: id, points }) =>
              points.flatMap((p, index) => {
                const d = Math.hypot(
                  p.x / unit + rect.left - e.clientX,
                  p.y / unit + rect.top - e.clientY,
                );
                return p.hidden ||
                  p.outside ||
                  d > (e.pointerType === "touch" ? 24 : 18)
                  ? []
                  : [
                      {
                        id,
                        index,
                        d,
                        priority:
                          id === selected ? (index === joint ? 0 : 1) : 2,
                      },
                    ];
              }),
            )
            .sort(
              (a, b) =>
                a.d - b.d || a.priority - b.priority || a.index - b.index,
            )[0];
    if (!hit) return;
    const { id, index } = hit;
    const f = scene.figures.find((x) => x.id === id)!;
    select(id);
    choose(index);
    let depth: number | undefined;
    if (index === -1 && target?.dataset.segment !== undefined) {
      const n = Number(target.dataset.segment);
      const pose = projectScene(view).find((p) => p.figureId === id)!;
      depth = depthOnSegment(
        pose.segments[n],
        pose.segmentDepths[n],
        (e.clientX - rect.left) * unit,
        (e.clientY - rect.top) * unit,
      );
    }
    begin(
      e,
      (x, y) => {
        const { rig, unreachable } = move(
          f.rig,
          index,
          view,
          (x - e.clientX) * unit,
          (y - e.clientY) * unit,
          0,
          depth,
          fitting,
        );
        limit(unreachable);
        if (rig === f.rig) return;
        return {
          figures: scene.figures.map((a) => (a === f ? { ...a, rig } : a)),
        };
      },
      source,
    );
  }
  function guide(kind: "seat" | "foreground") {
    if (!s[kind]) return null;
    return (
      <svg aria-hidden viewBox="0 0 1 1" className={"pose-" + kind}>
        {guides(s)[kind].map(([left, top, right, bottom, color], i) => (
          <rect
            key={i}
            x={left}
            y={top}
            width={right - left}
            height={bottom - top}
            fill={"#" + color.toString(16).padStart(6, "0")}
          />
        ))}
      </svg>
    );
  }
  function overlay(view: PoseScene, label: string) {
    const projections = projectScene(view);
    return (
      <svg
        className="pose-handles"
        viewBox="0 0 512 512"
        aria-label={label + " skeleton"}
        onPointerDownCapture={(e) => handle(e, view)}
      >
        {lines &&
          projections.map(({ figureId: id, points, segments }, k) => {
            const f = s.figures[k],
              color = colors[f.label],
              selectedHere = id === selected;
            const root = project(view, f.rig.root, 512);
            return (
              <g
                key={id}
                opacity={lineAlpha * (selectedHere ? 1 : 0.78)}
                stroke={color}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(id, e.dataTransfer.getData("text/plain"));
                }}
              >
                {segments.map(([x1, y1, x2, y2], i) => (
                  <line
                    key={i}
                    data-id={id}
                    data-joint="-1"
                    data-segment={i}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    strokeWidth={4}
                  />
                ))}
                {joint === -1 && !root.outside && !root.clipped && (
                  <path
                    aria-label={f.label + " · Body root"}
                    data-id={id}
                    data-joint="-1"
                    d={`M${root.x} ${root.y - 15} l15 15 -15 15 -15 -15 Z`}
                    fill="white"
                    strokeWidth={3}
                  />
                )}
                {joint !== -1 &&
                  points.map((p, i) => {
                    const active = selectedHere && joint === i,
                      guess = f.rig.slots[i].provenance === "estimated";
                    if (p.outside || p.hidden) return null;
                    const small =
                      (i > 0 && i < 11) || (i >= 17 && i < 23) || i >= 29;
                    const name =
                      f.label +
                      " · " +
                      names[i] +
                      (guess ? " · estimated" : "");
                    return (
                      <circle
                        key={i}
                        aria-label={name}
                        role="button"
                        tabIndex={small && !active ? -1 : 0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            select(id);
                            choose(i);
                          }
                        }}
                        data-id={id}
                        data-joint={i}
                        cx={p.x}
                        cy={p.y}
                        r={active ? 12 : small ? 3 : 8}
                        fill={active ? "white" : "#101927"}
                        strokeWidth={active ? 4 : 2.5}
                        strokeDasharray={guess ? "5 3" : undefined}
                      >
                        <title>{name}</title>
                      </circle>
                    );
                  })}
              </g>
            );
          })}
        <SolidOverlay view={view} id={objectId} fallback={failed} />
      </svg>
    );
  }
  function adjust(c: PhotoCrop, dx = 0, dy = 0, ds = 0) {
    const size = clamp(c.size + ds, 1, Math.min(width, height));
    return {
      size,
      left: clamp(c.left + dx, 0, width - size),
      top: clamp(c.top + dy, 0, height - size),
    };
  }
  function dragCrop(e: ReactPointer<SVGGraphicsElement>, resize: boolean) {
    if (!crop || !e.isPrimary || drag.current) return;
    const source = flush();
    if (!source) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const unit = 1 / e.currentTarget.getScreenCTM()!.a;
    begin(
      e,
      (x, y) => {
        const dx = (x - e.clientX) * unit,
          dy = (y - e.clientY) * unit;
        return {
          photoCrop: resize
            ? adjust(crop, 0, 0, Math.abs(dx) > Math.abs(dy) ? dx : dy)
            : adjust(crop, dx, dy),
        };
      },
      source,
    );
  }
  function layer(
    label: string,
    checked: boolean,
    toggle: (v: boolean) => void,
    alpha: number,
    fade: (v: number) => void,
  ) {
    return (
      <div className="pose-layer">
        <label>
          <input
            type="checkbox"
            checked={checked}
            onChange={() => toggle(!checked)}
          />
          {label}
        </label>
        <input
          aria-label={label + " opacity"}
          type="range"
          min="0"
          max="1"
          step=".05"
          value={alpha}
          disabled={!checked}
          onChange={(e) => fade(+e.target.value)}
        />
      </div>
    );
  }
  return (
    <div className="pose-work">
      <div className="row pose-modes">
        {mark && <button onClick={mark}>Mark joints on photo</button>}
        <button
          aria-pressed={joint !== -1 && fitting}
          onClick={() => {
            setFitting(true);
            choose(lastJoint);
            limit(false);
          }}
        >
          Fit joints
        </button>
        <button
          aria-pressed={joint !== -1 && !fitting}
          onClick={() => {
            setFitting(false);
            choose(lastJoint);
            limit(false);
          }}
        >
          Pose joints
        </button>
        <button aria-pressed={joint === -1} onClick={() => choose(-1)}>
          Move body
        </button>
        {current && (
          <small aria-live="polite">
            {joint !== -1 &&
              (fitsJoint(fitting, joint)
                ? "Adjust proportions · "
                : "Keep lengths · ")}
            {current.label} ·{" "}
            {joint === -1
              ? "Whole figure"
              : names[joint] +
                " · " +
                (joint < 11
                  ? "Head"
                  : joint < 17
                    ? "Arm"
                    : joint < 23
                      ? "Hand"
                      : joint < 29
                        ? "Leg"
                        : "Foot")}
          </small>
        )}
      </div>
      <div
        className="pose-panes"
        onPointerDownCapture={(e) => {
          const d = drag.current;
          if (d && e.pointerType === "touch" && d.pointer !== e.pointerId) {
            finish(false);
            // Transfer the first contact to OrbitControls before it receives the second.
            if (
              inspect.current?.contains(d.last.target as Node) &&
              inspect.current.contains(e.target as Node) &&
              !cropping
            )
              inspect.current.dispatchEvent(
                new PointerEvent("pointerdown", d.last),
              );
          }
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.pointer !== e.pointerId) return;
          if (
            e.pointerType === "touch" &&
            !d.next &&
            Math.hypot(e.clientX - d.last.clientX, e.clientY - d.last.clientY) <
              4
          )
            return;
          d.last = e.nativeEvent;
          d.next = d.apply(e.clientX, e.clientY);
          show(d.next);
        }}
        onPointerUp={(e) => {
          if (e.pointerId === drag.current?.pointer) finish(true);
        }}
        onPointerCancel={(e) => {
          if (e.pointerId === drag.current?.pointer) finish(false);
        }}
        onLostPointerCapture={(e) => {
          if (e.pointerId === drag.current?.pointer) finish(false);
        }}
      >
        <canvas
          key={attempt}
          ref={canvas}
          aria-hidden
          style={{ opacity: failed ? 0 : 1 }}
        />
        <div>
          <h3>Shot · {photoUrl ? "Photo" : "Custom"}</h3>
          <div className="pose-pane" ref={shot} role="group" aria-label="Shot">
            {photoUrl && crop && photo && (
              <svg
                viewBox={`${crop.left} ${crop.top} ${crop.size} ${crop.size}`}
              >
                <image
                  href={photoUrl}
                  width={width}
                  height={height}
                  opacity={photoAlpha}
                />
              </svg>
            )}
            {guide("seat")}
            {overlay(s, "Shot")}
            {guide("foreground")}
          </div>
        </div>
        <div>
          <h3>{cropping ? "Crop photo" : "Inspect · 3D"}</h3>
          <div
            className="pose-pane"
            ref={inspect}
            role="group"
            aria-label="Inspect"
          >
            {cropping && crop ? (
              <svg
                className="pose-crop"
                aria-label="Source crop"
                viewBox={`0 0 ${width} ${height}`}
              >
                <image href={photoUrl} width={width} height={height} />
                <path
                  fill="#000a"
                  fillRule="evenodd"
                  d={`M0 0H${width}V${height}H0Z M${crop.left} ${crop.top} h${crop.size} v${crop.size} h-${crop.size} Z`}
                />
                <rect
                  x={crop.left}
                  y={crop.top}
                  width={crop.size}
                  height={crop.size}
                  stroke="white"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  fill="transparent"
                  onPointerDownCapture={(e) => dragCrop(e, false)}
                />
                <circle
                  cx={crop.left + crop.size}
                  cy={crop.top + crop.size}
                  r={Math.max(width, height) * 0.032}
                  fill="#64e5ff"
                  onPointerDownCapture={(e) => dragCrop(e, true)}
                />
              </svg>
            ) : (
              overlay(inspecting, "Inspect")
            )}
          </div>
        </div>
      </div>
      {failed && (
        <p role="status">
          Shading unavailable. The skeleton is still editable.{" "}
          <button
            onClick={() => {
              fail(false);
              setStage(undefined);
              retry((n) => n + 1);
            }}
          >
            Retry shading
          </button>
        </p>
      )}
      <div className="pose-layers">
        {layer("Skeleton", lines, toggleLines, lineAlpha, fadeLines)}
        {layer("Mannequin", solid, toggleSolid, solidAlpha, fadeSolid)}
        {photoUrl && layer("Photo", photo, togglePhoto, photoAlpha, fadePhoto)}
      </div>
      <div className="row">
        {photoUrl && (
          <button aria-pressed={cropping} onClick={() => frame(!framing)}>
            {cropping ? "Done cropping" : "Crop photo"}
          </button>
        )}
        {origin.kind === "photo" && !photoUrl && (
          <button onClick={() => update({ camera: { mode: "photo" } })}>
            Match photo
          </button>
        )}
        {!cropping && (
          <>
            <button
              disabled={!current && !target(s, objectId)}
              onClick={() =>
                target(s, objectId)
                  ? stage?.focus(target(s, objectId)!.point, 1)
                  : current &&
                    stage?.focus(pivot(current.rig, joint), current.rig.scale)
              }
            >
              Focus
            </button>
            {target(s, objectId) &&
              [s, inspecting].map((view, i) =>
                [1, -1].map((sign) => (
                  <button
                    key={i + "-" + sign}
                    onClick={() => {
                      const source = flush();
                      if (!source) return;
                      const objects = slide(
                        { ...view, objects: source.objects },
                        objectId,
                        0,
                        0,
                        0.05 * sign,
                      );
                      objectReport(objects ? "" : moveLimit);
                      if (objects) update({ objects });
                    }}
                  >
                    {i ? "Inspect" : "Shot"} {sign > 0 ? "farther" : "closer"}
                  </button>
                )),
              )}
            <button onClick={() => stage?.fit()}>Fit all</button>
            <button onClick={() => stage?.fit(true)}>Reset inspection</button>
            <button
              disabled={!stage || !ShotCamera.safeParse(camera).success}
              onClick={() => update({ camera })}
            >
              Use custom shot
            </button>
          </>
        )}
      </div>
      {cropping && crop ? (
        <>
          <small>
            Move the square or drag its blue corner. The shot updates as you
            frame it.
          </small>
          <div className="row">
            {(["left", "top", "size"] as const).map((k) => (
              <label key={k}>
                Crop {k}
                <input
                  type="number"
                  min={k === "size" ? 1 : 0}
                  max={
                    k === "size"
                      ? Math.min(width, height)
                      : (k === "left" ? width : height) - crop.size
                  }
                  step="any"
                  value={field?.key === k ? field.text : crop[k]}
                  onBlur={() => {
                    edit(undefined);
                    if (
                      field?.crop &&
                      scene.photoCrop &&
                      field.crop[k] !== scene.photoCrop[k]
                    )
                      update({ photoCrop: field.crop });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      edit(undefined);
                    }
                  }}
                  onChange={(e) => {
                    const initial = scene.photoCrop;
                    if (!initial) return;
                    const text = e.target.value;
                    if (!Number.isFinite(e.target.valueAsNumber)) {
                      edit({ key: k, text });
                      return;
                    }
                    const delta = e.target.valueAsNumber - initial[k];
                    edit({
                      key: k,
                      text,
                      crop: adjust(
                        initial,
                        k === "left" ? delta : 0,
                        k === "top" ? delta : 0,
                        k === "size" ? delta : 0,
                      ),
                    });
                  }}
                />
              </label>
            ))}
          </div>
        </>
      ) : (
        <>
          <small>
            Drag a joint to pose. In Move body, drag the diamond or a bone.
            Dashed joints are estimates. In Inspect, drag to orbit, Shift-drag
            to pan and scroll to zoom. Pinch or pan with two fingers.
          </small>
          <details>
            <summary>Inspection controls</summary>
            <div className="row">
              {nav.map(([name, ...args]) => (
                <button key={name} onClick={() => stage?.navigate(...args)}>
                  {name}
                </button>
              ))}
              <button onClick={() => stage?.navigate(Math.PI)}>
                Front / back
              </button>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
