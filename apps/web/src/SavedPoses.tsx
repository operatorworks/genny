import { useEffect, useState, useRef, useImperativeHandle } from "react";
import {
  SavedPose,
  type Asset,
  type PoseChange,
  type CreatePose,
} from "@genny/contracts";
import { projectScene } from "@genny/pose3d";
import { api, ApiError } from "./api.js";
import { colors } from "./PoseViews.js";

export type PoseIntent =
  | { kind: "current" | "blank" }
  | { kind: "photo"; asset: Asset }
  | { kind: "edit" | "copy"; pose: SavedPose };
export async function listPoses() {
  return SavedPose.array().parse(await api("poses"));
}
export async function writePose(
  input:
    CreatePose | { original: SavedPose; change: Omit<PoseChange, "revision"> },
) {
  const original = "original" in input ? input.original : undefined;
  const id = "original" in input ? input.original.id : input.id;
  const fields = "original" in input ? input.change : input;
  try {
    return SavedPose.parse(
      await (original
        ? api(
            "poses/" + id,
            { ...fields, revision: original.revision },
            undefined,
            "PATCH",
          )
        : api("poses", input)),
    );
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status < 500 &&
      !(original && error.code === "conflict")
    )
      throw error;
    const found = (await listPoses()).find((p) => p.id === id);
    if (
      found &&
      (!original || found.revision === original.revision + 1) &&
      Object.entries({ archived: false, ...original, ...fields }).every(
        ([key, v]) =>
          key === "revision" ||
          JSON.stringify(found[key as keyof SavedPose]) === JSON.stringify(v),
      )
    )
      return found;
    throw error;
  }
}
export function SavedPoses({
  launch,
  blocked,
  canLeave,
}: {
  launch: (intent: PoseIntent) => void;
  blocked: boolean;
  canLeave: React.RefObject<(() => boolean) | null>;
}) {
  const [items, set] = useState<SavedPose[]>(),
    [error, report] = useState(""),
    [archived, archive] = useState(false),
    [busy, working] = useState(false);
  const sequence = useRef(0);
  useImperativeHandle(canLeave, () => () => !busy);
  async function load() {
    const n = ++sequence.current;
    report("");
    try {
      const poses = await listPoses();
      if (n === sequence.current) set(poses);
    } catch {
      if (n === sequence.current) report("Could not load poses.");
    }
  }
  useEffect(() => {
    void load();
    return () => {
      sequence.current++;
    };
  }, []);
  async function patch(
    p: SavedPose,
    change: { name: string } | { archived: boolean },
  ) {
    working(true);
    try {
      await writePose({ original: p, change });
      await load();
    } catch (e) {
      await load();
      report((e as Error).message);
    } finally {
      working(false);
    }
  }
  const shown = items?.filter((p) => p.archived === archived);
  return (
    <fieldset disabled={busy} className="collection uploads">
      <div className="row">
        <button
          className="primary"
          disabled={blocked}
          onClick={() => launch({ kind: "blank" })}
        >
          + New pose
        </button>
        <button aria-pressed={archived} onClick={() => archive(!archived)}>
          Archived
        </button>
      </div>
      {error ? (
        <p role="alert">
          {error} <button onClick={() => void load()}>Retry</button>
        </p>
      ) : !shown ? (
        <p>Loading poses…</p>
      ) : !shown.length ? (
        <p>
          {archived
            ? "No archived poses."
            : "Save a pose in the editor to reuse it here."}
        </p>
      ) : null}
      <div className="results">
        {shown?.map((p) => (
          <article key={p.id}>
            <svg
              viewBox="0 0 512 512"
              role="img"
              aria-label={p.name + " preview"}
            >
              {projectScene(p.scene).map(({ figureId, segments }, i) => (
                <g
                  key={figureId}
                  stroke={colors[p.scene.figures[i].label]}
                  strokeWidth={8}
                  strokeLinecap="round"
                >
                  {segments.map(([x1, y1, x2, y2], j) => (
                    <line key={j} x1={x1} y1={y1} x2={x2} y2={y2} />
                  ))}
                </g>
              ))}
            </svg>
            <strong>{p.name}</strong>
            <small>
              {p.scene.figures.length === 1
                ? "1 person"
                : p.scene.figures.length + " people"}{" "}
              · {p.scene.origin.kind === "photo" ? "Photo" : "Manual"}
            </small>
            <div className="row">
              {!archived && (
                <>
                  <button
                    disabled={blocked}
                    onClick={() => launch({ kind: "copy", pose: p })}
                  >
                    Use in Create
                  </button>
                  <button
                    disabled={blocked}
                    onClick={() => launch({ kind: "edit", pose: p })}
                  >
                    Edit pose
                  </button>
                  <button
                    onClick={() => {
                      const name = prompt("New pose name", p.name)?.trim();
                      if (name && name !== p.name) void patch(p, { name });
                    }}
                  >
                    Rename
                  </button>
                </>
              )}
              <button onClick={() => void patch(p, { archived: !archived })}>
                {archived ? "Restore" : "Archive"}
              </button>
            </div>
          </article>
        ))}
      </div>
    </fieldset>
  );
}
