import { useImperativeHandle } from "react";
import { anchors, type FigureRig, type PoseScene } from "@genny/contracts";
import { solveLimb, hidden, project } from "@genny/pose3d";
import {
  type Figure,
  fitsJoint,
  move,
  names,
  limbEnd,
  layer,
  pivot,
  turn,
  separatedHands,
  resizeRig,
} from "./poseDraft.js";
export function FigureControls({
  fitting,
  shortcuts,
  f,
  scene: s,
  joint,
  choose,
  limit,
  unreachable,
  changeRig,
}: {
  fitting: boolean;
  shortcuts: React.Ref<(key: string, step: number) => boolean>;
  f: Figure;
  scene: PoseScene;
  joint: number;
  choose: (joint: number) => void;
  limit: (v: boolean) => void;
  unreachable: boolean;
  changeRig: (rig: FigureRig) => void;
}) {
  const slot = f.rig.slots[joint],
    end = limbEnd(joint),
    projection = project(s, pivot(f.rig, joint), 512),
    masked = joint >= 0 && hidden(f.rig, joint);
  function figure(rig: FigureRig, clamped = false) {
    limit(clamped);
    if (f.rig !== rig) changeRig(rig);
  }
  function nudge(dx: number, dy: number, dz = 0) {
    const result = move(f.rig, joint, s, dx, dy, dz, undefined, fitting);
    figure(result.rig, result.unreachable);
  }
  function swivel(angle: number) {
    if (end !== undefined) {
      const result = solveLimb(f.rig, end, pivot(f.rig, end), angle);
      figure(result.rig, result.unreachable);
    }
  }
  useImperativeHandle(shortcuts, () => (key, step) => {
    if (masked) return false;
    const i = ["arrowleft", "arrowup", "arrowdown", "arrowright"].indexOf(key);
    if (i >= 0) nudge([-1, 0, 0, 1][i] * step, [0, -1, 1, 0][i] * step);
    else if (key === "[" || key === "]")
      nudge(0, 0, key === "[" ? -0.04 : 0.04);
    else if (end !== undefined && (key === "," || key === "."))
      swivel(((key === "," ? -1 : 1) * Math.PI) / 12);
    else return false;
    return true;
  });
  return (
    <>
      <div className="row">
        <button
          disabled={f.rig.scale <= 0.1}
          onClick={() => figure(layer(f.rig, s.camera, 1 / 1.1))}
        >
          Layer nearer
        </button>
        <button
          disabled={f.rig.scale >= 5}
          onClick={() => figure(layer(f.rig, s.camera, 1.1))}
        >
          Layer farther
        </button>
      </div>
      <label>
        Move
        <select
          value={joint}
          onChange={(e) => {
            choose(+e.target.value);
            limit(false);
          }}
        >
          <option value="-1">Whole figure</option>
          {names.map((name, i) => (
            <option key={i} value={i}>
              {name}
              {hidden(f.rig, i) ? " · hidden" : ""}
              {f.rig.slots[i].provenance === "estimated" ? " · estimated" : ""}
            </option>
          ))}
        </select>
      </label>
      <output aria-label="Shot position">
        {projection.clipped
          ? "Clipped"
          : `X ${projection.x.toFixed(2)} · Y ${projection.y.toFixed(2)}`}{" "}
        · {projection.depth.toFixed(3)} m ·{" "}
        {projection.outside ? "Outside shot" : "In shot"}
        {masked ? " · hidden" : ""}
      </output>
      {slot && (
        <small>
          {slot.provenance === "estimated"
            ? "Estimated joint"
            : slot.provenance === "detected"
              ? "Detected joint"
              : "Edited joint"}
          {slot.observation &&
            " · " + Math.round(slot.confidence * 100) + "% confidence"}
          {!slot.observation?.world &&
            slot.provenance === "detected" &&
            " · estimated depth"}
        </small>
      )}
      <div className="row">
        {["←", "↑", "↓", "→"].map((arrow, i) => (
          <button
            key={i}
            disabled={masked}
            aria-label={"Nudge " + arrow}
            onClick={() => nudge([-1, 0, 0, 1][i], [0, -1, 1, 0][i])}
          >
            {arrow}
          </button>
        ))}
        {slot && !anchors.includes(joint) && (
          <button
            disabled={masked && !slot.hidden}
            onClick={() => {
              const next = structuredClone(f.rig);
              next.slots[joint].hidden = !slot.hidden;
              figure(next);
            }}
          >
            {slot.hidden
              ? "Restore joint"
              : masked
                ? "Restore parent first"
                : "Hide joint"}
          </button>
        )}
      </div>
      <div className="row">
        <button disabled={masked} onClick={() => nudge(0, 0, -0.04)}>
          Depth nearer
        </button>
        <button disabled={masked} onClick={() => nudge(0, 0, 0.04)}>
          Depth farther
        </button>
        {end !== undefined && (
          <>
            <button disabled={masked} onClick={() => swivel(-Math.PI / 12)}>
              Bend left
            </button>
            <button disabled={masked} onClick={() => swivel(Math.PI / 12)}>
              Bend right
            </button>
            <button disabled={masked} onClick={() => swivel(Math.PI)}>
              Flip bend
            </button>
          </>
        )}
      </div>
      {unreachable && (
        <small role="status">
          {fitsJoint(fitting, joint)
            ? "Proportion limit reached. Adjust depth or move a neighboring joint."
            : "Joint constrained by bone length. Try another angle or adjust depth."}
        </small>
      )}
      {separatedHands(s) && (
        <small role="status">
          Hands overlap on screen but are apart in depth. Adjust wrist depth to
          bring them together.
        </small>
      )}
      <details>
        <summary>Scale and rotation</summary>
        <div className="row">
          <button onClick={() => figure(resizeRig(f.rig, joint, 1 / 1.1))}>
            Smaller
          </button>
          <span>{f.rig.scale.toFixed(2)}×</span>
          <button onClick={() => figure(resizeRig(f.rig, joint, 1.1))}>
            Larger
          </button>
        </div>
        {(["Facing", "Chest", "Head"] as const).map((part) => (
          <div className="row" key={part}>
            {part}
            {["left", "right", "up", "down"].map((name, i) => (
              <button
                key={name}
                aria-label={part + " " + name}
                onClick={() =>
                  figure(
                    turn(
                      f.rig,
                      part,
                      ((i % 2 ? 1 : -1) * Math.PI) / 12,
                      i >= 2,
                    ),
                  )
                }
              >
                {["←", "→", "↑", "↓"][i]}
              </button>
            ))}
          </div>
        ))}
      </details>
    </>
  );
}
