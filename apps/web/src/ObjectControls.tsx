import { useState, useEffect, useImperativeHandle, type Ref } from "react";
import { partLimit, SceneObject, type PoseScene } from "@genny/contracts";
import { axis, axes, swatches, transformObject, type V } from "@genny/pose3d";
import { editScene } from "./poseDraft.js";
import {
  groupObjects,
  placeObject,
  splitObject,
  target,
} from "./poseObjects.js";

export type Flush = () => PoseScene | undefined;
const objectLimit =
  "Check the name (1–60 characters), position (±100 m) and dimensions (0.01–10 m).";
export function ObjectControls({
  scene,
  id,
  select,
  commit,
  flush,
  error,
  report,
}: {
  scene: PoseScene;
  id: string;
  select: (id: string) => void;
  commit: (s: PoseScene) => void;
  flush: Ref<Flush>;
  error: string;
  report: (s: string) => void;
}) {
  const objects = scene.objects ?? [],
    active = target(scene, id);
  const [checked, check] = useState<string[]>([]),
    [groupName, name] = useState<string>();
  const [field, edit] = useState<{
    key: string;
    text: string;
    candidate?: SceneObject;
  }>();
  useEffect(() => {
    report("");
    edit(undefined);
    check((ids) => ids.filter((i) => scene.objects?.some((o) => o.id === i)));
    name(undefined);
  }, [scene, id]);
  function save(list: SceneObject[], next = id) {
    const s = editScene(scene, { objects: list });
    report("");
    commit(s);
    select(next);
    return s;
  }
  function replace(o?: SceneObject) {
    if (!o) {
      report(objectLimit);
      return;
    }
    return save(objects.map((x) => (x.id === o.id ? o : x)));
  }
  function finish() {
    if (!field) return scene;
    if (!field.candidate) {
      report(objectLimit);
      return;
    }
    edit(undefined);
    return replace(field.candidate);
  }
  useImperativeHandle(flush, () => finish);
  function controls({ object: o, part, point }: NonNullable<typeof active>) {
    const apply = (change: Parameters<typeof transformObject>[1]) =>
      transformObject(o, change, part?.id);
    function input(
      key: string,
      value: string | number,
      make: (v: string) => SceneObject | undefined,
    ) {
      const numeric = typeof value === "number";
      return (
        <label key={key}>
          {key}
          <input
            type={numeric ? "number" : "text"}
            step={numeric ? "any" : undefined}
            value={
              field?.key === key
                ? field.text
                : numeric
                  ? +value.toFixed(6)
                  : value
            }
            onChange={(e) => {
              const text = e.target.value;
              edit({
                key,
                text,
                candidate: text.trim() ? make(text) : undefined,
              });
              report("");
            }}
            onBlur={() => {
              if (field?.key === key) finish();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                edit(undefined);
                report("");
              }
            }}
          />
        </label>
      );
    }
    const member = part && o.parts.length > 1;
    return (
      <>
        {input(
          member ? "Part name" : "Object label",
          member ? part.name : o.label,
          (text) =>
            SceneObject.safeParse({
              ...o,
              label: member ? o.label : text,
              parts: o.parts.map((p) =>
                p === part ? { ...p, name: text } : p,
              ),
            }).data,
        )}
        <small>World position (m)</small>
        <div className="solid-fields">
          {axes.map((a, i) =>
            input("Position " + "XYZ"[i], point[i], (v) =>
              apply({ move: a.map((x) => x * (Number(v) - point[i])) as V }),
            ),
          )}
        </div>
        {part && (
          <>
            <small>Local dimensions (m)</small>
            <div className="solid-fields">
              {["Width", "Height", "Depth"].map((k, i) =>
                input(k, part.size[i], (v) =>
                  apply({ size: part.size.with(i, Number(v)) as V }),
                ),
              )}
            </div>
          </>
        )}
        <small>
          Rotate {part ? "local" : "world"} axes (degrees) · Scale all by factor
        </small>
        <div className="solid-fields">
          {axes.map((a, i) =>
            input("Rotate " + "XYZ"[i], 0, (v) =>
              apply({ turn: axis(a, (Number(v) * Math.PI) / 180) }),
            ),
          )}
        </div>
        {input("Scale all", 1, (v) => apply({ scale: Number(v) }))}
        {member && (
          <button
            onClick={() => {
              const parts = o.parts.filter((x) => x !== part);
              save(
                objects.map((x) =>
                  x !== o
                    ? x
                    : {
                        ...o,
                        parts,
                        label: parts.length === 1 ? parts[0].name : o.label,
                      },
                ),
                o.id,
              );
            }}
          >
            Delete part
          </button>
        )}
        {o.parts.length > 1 && (
          <button
            onClick={() => {
              const split = splitObject(o);
              save(
                objects.flatMap((x) => (x === o ? split : [x])),
                split[0].id,
              );
            }}
          >
            Ungroup
          </button>
        )}
        <button
          onClick={() =>
            save(
              objects.filter((x) => x !== o),
              "",
            )
          }
        >
          Delete object
        </button>
      </>
    );
  }
  return (
    <section className="solid-controls">
      <h3>Objects</h3>
      <div className="row">
        {(["cube", "sphere", "cylinder"] as const).map((shape) => (
          <button
            key={shape}
            disabled={objects.flatMap((o) => o.parts).length >= partLimit}
            onClick={() => {
              const o = placeObject(scene, shape);
              if (o) save([...objects, o], o.id);
              else report("Reframe the shot to add an object");
            }}
          >
            Add {shape}
          </button>
        ))}
      </div>
      {objects.map((o, i) => (
        <div key={o.id}>
          <div className="row">
            <input
              type="checkbox"
              aria-label={"Group " + o.label}
              checked={checked.includes(o.id)}
              onChange={(e) =>
                check(
                  e.target.checked
                    ? [...checked, o.id]
                    : checked.filter((x) => x !== o.id),
                )
              }
            />
            <button
              aria-pressed={id === o.id}
              onClick={() => {
                report("");
                select(o.id);
              }}
            >
              <span style={{ color: swatches[i][1] }}>●</span>
              {o.label}
            </button>
          </div>
          {o.parts.length > 1 && (
            <details>
              <summary>{o.parts.length} parts</summary>
              {o.parts.map((p) => (
                <button
                  key={p.id}
                  aria-pressed={p.id === id}
                  onClick={() => {
                    report("");
                    select(p.id);
                  }}
                >
                  {p.name}
                </button>
              ))}
            </details>
          )}
        </div>
      ))}
      {objects.length > 1 &&
        (groupName === undefined ? (
          <button disabled={checked.length < 2} onClick={() => name("")}>
            Group
          </button>
        ) : (
          <>
            <label>
              Group label
              <input value={groupName} onChange={(e) => name(e.target.value)} />
            </label>
            <div className="row">
              <button
                disabled={checked.length < 2}
                onClick={() => {
                  const result = groupObjects(objects, checked, groupName);
                  if (result) save(result.objects, result.group.id);
                  else
                    report(
                      "Enter a group label of 1–60 characters on one line.",
                    );
                }}
              >
                Confirm group
              </button>
              <button
                onClick={() => {
                  name(undefined);
                  report("");
                }}
              >
                Cancel group
              </button>
            </div>
          </>
        ))}
      {active && controls(active)}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}
