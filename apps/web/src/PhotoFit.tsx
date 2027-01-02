import { useState, useRef } from "react";
import { bones, imageUrl, type FigureRig } from "@genny/contracts";
import { guidePhoto, fitJoints, clamp, type PhotoPin } from "@genny/pose3d";
import { Dialog } from "./Dialog.js";
import { names, type Figure } from "./poseDraft.js";

const pinOrder = fitJoints;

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
  const [joint, choose] = useState(pinOrder[0]);
  const [preview, show] = useState<PhotoPin>();
  const pointer = useRef<{
    id: number;
    x: number;
    y: number;
    hit: number;
  } | null>(null);
  const replace = (p: PhotoPin) => [...pins.filter((a) => a.i !== p.i), p];
  const active = preview ? replace(preview) : pins;
  const { rig, pixels, missed } = guidePhoto(figure.rig, width, height, active);
  const size = Math.max(width, height);
  function point(e: React.PointerEvent<SVGSVGElement>, i: number) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM()!.inverse(),
    );
    return { i, x: clamp(p.x, 0, width), y: clamp(p.y, 0, height) };
  }
  function dragPoint(e: React.PointerEvent<SVGSVGElement>) {
    const start = pointer.current;
    if (!start || start.id !== e.pointerId) return;
    // A tap can place overlapping landmarks. Only a drag grabs a mark.
    return point(
      e,
      Math.hypot(start.x - e.clientX, start.y - e.clientY) < 4
        ? joint
        : start.hit,
    );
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
        Mark shoulders and hips from the person’s perspective. Drag a mark to
        adjust it.
      </p>
      <div className="row">
        <label>
          Place next
          <select value={joint} onChange={(e) => choose(+e.target.value)}>
            {pinOrder.map((i) => (
              <option key={i} value={i}>
                {names[i]}
                {pins.some((p) => p.i === i) ? " ✓" : ""}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={!pins.length}
          onClick={() => {
            choose(pins[pins.length - 1].i);
            set(pins.slice(0, -1));
          }}
        >
          Remove last
        </button>
        <button
          disabled={!pins.length}
          onClick={() => {
            choose(pinOrder[0]);
            set([]);
          }}
        >
          Clear marks
        </button>
      </div>
      <svg
        aria-label="Mark joints on full photo"
        viewBox={"0 0 " + width + " " + height}
        style={{ aspectRatio: width / height }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || pointer.current !== null)
            return;
          const key = (e.target as SVGElement).dataset.pin;
          pointer.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            hit: key === undefined ? joint : +key,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          if (key === undefined) show(point(e, joint));
        }}
        onPointerMove={(e) => {
          const next = dragPoint(e);
          if (next) show(next);
        }}
        onPointerUp={(e) => {
          const pin = dragPoint(e);
          if (!pin) return;
          const next = replace(pin);
          set(next);
          if (pin.i === joint)
            choose(pinOrder.find((i) => !next.some((p) => p.i === i)) ?? joint);
          stop();
        }}
        onLostPointerCapture={(e) => {
          if (e.pointerId === pointer.current?.id) stop();
        }}
        onPointerCancel={(e) => {
          if (e.pointerId === pointer.current?.id) stop();
        }}
      >
        <image href={imageUrl(assetId)} width={width} height={height} />
        <g stroke="#64e5ff" strokeWidth={2} fill="none" pointerEvents="none">
          <line
            vectorEffect="non-scaling-stroke"
            x1={pixels[0].x}
            y1={pixels[0].y}
            x2={(pixels[11].x + pixels[12].x) / 2}
            y2={(pixels[11].y + pixels[12].y) / 2}
          />
          {bones
            .filter(([a, b]) => pinOrder.includes(a) && pinOrder.includes(b))
            .map(([a, b]) => (
              <line
                key={a + "-" + b}
                vectorEffect="non-scaling-stroke"
                x1={pixels[a].x}
                y1={pixels[a].y}
                x2={pixels[b].x}
                y2={pixels[b].y}
              />
            ))}
          {pinOrder.map((i) => (
            <circle
              key={i}
              cx={pixels[i].x}
              cy={pixels[i].y}
              r={size * 0.007}
              vectorEffect="non-scaling-stroke"
              fill="#101927"
            />
          ))}
        </g>
        {active.map((p) => (
          <g key={p.i}>
            <circle
              cx={p.x}
              cy={p.y}
              r={size * 0.014}
              stroke="black"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              fill={missed.includes(p) ? "#ff8060" : "#ffcf55"}
            />
            <circle
              data-pin={p.i}
              aria-label={names[p.i]}
              cx={p.x}
              cy={p.y}
              r={size * 0.025}
              fill="transparent"
            >
              <title>{names[p.i]}</title>
            </circle>
          </g>
        ))}
      </svg>
      <div className="row">
        <button
          className="primary"
          disabled={!pins.length || !!preview}
          onClick={() => apply(rig)}
        >
          Apply fit
        </button>
        <button onClick={cancel}>Cancel</button>
        <small role="status">
          {missed.length
            ? "Proportion limit near " +
              missed.map((p) => names[p.i]).join(", ") +
              ". Check the preview before applying."
            : pins.length +
              " marked · Blue estimates from " +
              (figure.rig.slots.some((s) => s.observation)
                ? "photo detection"
                : "a mannequin")}
        </small>
      </div>
    </Dialog>
  );
}
