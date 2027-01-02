import { useState, useRef, type PointerEvent } from "react";
import { imageUrl, type FigureRig } from "@genny/contracts";
import { guidePhoto, fitJoints, clamp, type PhotoPin } from "@genny/pose3d";
import { Dialog } from "./Dialog.js";
import { names, type Figure } from "./poseDraft.js";

type Drag = { id: number; start: PhotoPin; original?: PhotoPin };
const pinOrder = [...fitJoints.filter((i) => i !== 0), 0];

export function PhotoFit({
  figure,
  assetId,
  width,
  height,
  cancel,
  apply,
}: {
  figure: Figure;
  assetId: string;
  width: number;
  height: number;
  cancel: () => void;
  apply: (rig: FigureRig) => void;
}) {
  const [pins, set] = useState<PhotoPin[]>([]);
  const [joint, choose] = useState<number>();
  const [preview, show] = useState<PhotoPin>();
  const pointer = useRef<Drag | null>(null);
  const replace = (p: PhotoPin) =>
    pins.some((a) => a.i === p.i)
      ? pins.map((a) => (a.i === p.i ? p : a))
      : [...pins, p];
  const active = preview ? replace(preview) : pins;
  const { rig, missed } = guidePhoto(figure.rig, width, height, pins);
  function position(e: PointerEvent<SVGSVGElement>) {
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM()!.inverse(),
    );
  }
  function begin(e: PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary || e.button !== 0 || pointer.current) return;
    const { x, y } = position(e);
    const scale = e.currentTarget.getScreenCTM()!.a;
    // Resolve the nearest mark once. Pointer jitter and short drags can
    // never change a move into a placement.
    let radius = e.pointerType === "touch" ? 22 : 13;
    let original: PhotoPin | undefined;
    for (const p of pins) {
      const distance = Math.hypot(x - p.x, y - p.y) * scale;
      if (distance <= radius) {
        original = p;
        radius = distance;
      }
    }
    const i = original?.i ?? joint;
    if (i === undefined) return;
    pointer.current = { id: e.pointerId, start: { i, x, y }, original };
    e.currentTarget.setPointerCapture(e.pointerId);
    show(original ?? { i, x, y });
  }
  function move(e: PointerEvent<SVGSVGElement>, commit = false) {
    const d = pointer.current;
    if (!d || e.pointerId !== d.id) return;
    const { x, y } = position(e);
    const pin = {
      i: d.start.i,
      x: clamp(d.original ? d.original.x + (x - d.start.x) : x, 0, width),
      y: clamp(d.original ? d.original.y + (y - d.start.y) : y, 0, height),
    };
    if (!commit) {
      show(pin);
      return;
    }
    set(replace(pin));
    choose(undefined);
    stop();
  }
  function stop() {
    pointer.current = null;
    show(undefined);
  }
  return (
    <Dialog
      title={"Mark joints · " + figure.label}
      className="photo-fit"
      close={cancel}
    >
      <p>
        Choose a joint, then tap the photo. Drag a point to move it. Use the
        person’s left and right.
      </p>
      <div className="mark-layout">
        <div role="group" aria-label="Choose a joint" className="mark-tools">
          {pinOrder.map((i) => {
            const placed = pins.some((p) => p.i === i);
            return (
              <button
                key={i}
                aria-label={names[i]}
                aria-pressed={joint === i}
                aria-description={
                  placed ? "Marked. Select to reposition." : "Unmarked"
                }
                disabled={!!preview}
                onClick={() => choose(joint === i ? undefined : i)}
              >
                <span>
                  {names[i].replace("Left ", "L ").replace("Right ", "R ")}
                </span>
                <span
                  aria-hidden
                  style={{ visibility: placed ? "visible" : "hidden" }}
                >
                  ✓
                </span>
              </button>
            );
          })}
        </div>
        <div className="mark-board">
          <small role="status">
            {preview
              ? names[preview.i]
              : joint !== undefined
                ? "Place " + names[joint]
                : pins.length
                  ? pins.length + " marked · Drag to adjust"
                  : "Choose a joint to start"}
          </small>
          <svg
            aria-label="Mark joints on full photo"
            viewBox={"0 0 " + width + " " + height}
            style={{
              aspectRatio: width / height,
              cursor: joint === undefined ? "default" : "crosshair",
            }}
            onPointerDown={begin}
            onPointerMove={(e) => move(e)}
            onPointerUp={(e) => move(e, true)}
            onLostPointerCapture={(e) => {
              if (e.pointerId === pointer.current?.id) stop();
            }}
            onPointerCancel={(e) => {
              if (e.pointerId === pointer.current?.id) stop();
            }}
          >
            <image href={imageUrl(assetId)} width={width} height={height} />
            {active.map((p) => (
              <circle
                key={p.i}
                data-pin={p.i}
                aria-label={names[p.i]}
                cx={p.x}
                cy={p.y}
                r={Math.max(width, height) * 0.014}
                vectorEffect="non-scaling-stroke"
                stroke="#101927"
                strokeWidth={2}
                fill={p.i === (preview?.i ?? joint) ? "#64e5ff" : "#ffcf55"}
              >
                <title>{names[p.i]}</title>
              </circle>
            ))}
          </svg>
        </div>
      </div>
      {!!missed.length && (
        <small role="status">
          Near the proportion limit for{" "}
          {missed.map((p) => names[p.i]).join(", ")}. The fit may differ
          slightly.
        </small>
      )}
      <div className="row">
        <button
          className="primary"
          disabled={!pins.length || !!preview}
          onClick={() => apply(rig)}
        >
          Apply fit
        </button>
        <button
          disabled={!pins.length || !!preview}
          onClick={() => {
            set(pins.slice(0, -1));
            choose(undefined);
          }}
        >
          Remove last
        </button>
        <button
          disabled={!pins.length || !!preview}
          onClick={() => {
            set([]);
            choose(undefined);
          }}
        >
          Clear marks
        </button>
        <button onClick={cancel}>Cancel</button>
      </div>
    </Dialog>
  );
}
