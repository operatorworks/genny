import { ObjectControls, type Flush } from "./ObjectControls.js";
import {
  Mapped,
  type PoseDraft,
  Extraction,
  type Asset,
} from "@genny/contracts";
import { useState, useRef, useEffect, useImperativeHandle } from "react";
import { api } from "./api.js";
import { Dialog } from "./Dialog.js";
import { PoseViews, colors } from "./PoseViews.js";
import { FigureControls } from "./FigureControls.js";

import {
  assign,
  editScene,
  type SceneEdit,
  detected,
  labels,
  equivalent,
  names,
  scratch,
  template,
  transition,
  type History,
} from "./poseDraft.js";
function sourceId({ scene: { origin } }: PoseDraft) {
  return origin.kind === "photo" ? origin.assetId : "";
}
export function PoseEditor({
  canLeave,
  initialPhoto,
  value,
  assets,
  save,
  close,
  reload,
}: {
  canLeave: React.RefObject<(() => boolean) | null>;
  initialPhoto?: string;
  value?: Mapped;
  assets: Asset[];
  save: (m: Mapped) => void;
  close: () => void;
  reload: () => void;
}) {
  const [unreachable, limit] = useState(false),
    [anchor, place] = useState(0);
  const [collapsed, collapse] = useState(false);
  const [initial] = useState(() => value ?? scratch());
  const [history, set] = useState<History>({ now: initial, past: [] });
  const [selection, setSelection] = useState(
      initial.scene.figures[0]?.id ?? "",
    ),
    [joint, choose] = useState(15);
  function select(id: string) {
    pickObject("");
    objectReport("");
    setSelection(id);
    limit(false);
  }
  const [selectedPhoto, pick] = useState(initialPhoto ?? sourceId(initial));
  const sources = assets.filter((a) => a.role === "pose" && !a.archived);
  const available = (assetId: string) => sources.some((a) => a.id === assetId);
  const photo = available(selectedPhoto) ? selectedPhoto : "";
  const [warning, warn] = useState("");
  const [error, report] = useState(""),
    [busy, working] = useState(false),
    [extra, resolve] = useState<Extraction>();
  const flush = useRef<Flush>(null);
  const [objectId, pickObject] = useState(""),
    [objectError, objectReport] = useState("");
  const version = useRef(0);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  const { now: m, past } = history,
    { scene: s, bindings } = m;
  const f = s.figures.find((x) => x.id === selection) ?? s.figures[0],
    id = f?.id ?? "",
    b = bindings.find((x) => x.figureId === id);
  const photos = assets.filter((a) => !a.archived && a.role === "character");
  const get = (key: string) =>
    photos.find(
      (a) =>
        a.id === bindings.find((x) => x.figureId === key)?.characterAssetId,
    );
  function canDiscard() {
    return !past.length || confirm("Discard pose changes?");
  }
  useImperativeHandle(canLeave, () => canDiscard);
  function change(next: PoseDraft) {
    if (busy || extra) return;
    set((h) => transition(h, next));
  }
  function update(patch: SceneEdit) {
    change({ ...m, scene: editScene(s, patch) });
  }
  function syncSource(next: PoseDraft) {
    pickObject("");
    objectReport("");
    limit(false);
    pick(sourceId(next));
    report("");
    warn("");
    resolve(undefined);
  }
  function replace(next: PoseDraft) {
    syncSource(next);
    select(next.scene.figures[0]?.id ?? "");
    set((h) => transition(h, next));
  }
  function importPhoto(result: Extraction) {
    const warnings = [...result.warnings];
    const next = detected(result, s.expectedCount, warnings);
    if (
      s.origin.kind === "photo" &&
      s.origin.assetId === result.origin.assetId &&
      s.origin.hash === result.origin.hash &&
      s.width === result.width &&
      s.height === result.height
    )
      next.scene.photoCrop = s.photoCrop;
    replace(next);
    warn(warnings.join(" "));
  }
  function undo() {
    const previous = past[past.length - 1];
    syncSource(previous);
    select(
      previous.scene.figures.find((x) => x.id === id)?.id ??
        previous.scene.figures[0]?.id ??
        "",
    );
    set({ now: previous, past: past.slice(0, -1) });
  }
  function discard() {
    return (
      (!value && !past.length && !extra) ||
      confirm("Discard current pose edits, objects and portrait assignments?")
    );
  }
  async function extract(file?: File) {
    if (!discard()) return;
    const token = ++version.current;
    working(true);
    report("");
    warn("");
    resolve(undefined);
    try {
      let assetId = photo;
      if (file) {
        const data = new FormData();
        data.set("role", "pose");
        data.set("name", file.name.slice(0, 120));
        data.set("file", file);
        const asset = await api<Asset>("assets", data);
        if (token !== version.current) return;
        assetId = asset.id;
        pick(assetId);
        reload();
      }
      const result = Extraction.parse(
        await api("pose/extract", { assetId, expectedCount: s.expectedCount }),
      );
      if (token !== version.current) return;
      if (result.candidates.length > 3) {
        resolve(result);
        warn(result.warnings.join(" "));
      } else importPhoto(result);
    } catch (e) {
      if (token === version.current) report((e as Error).message);
    } finally {
      if (token === version.current) working(false);
    }
  }
  function bind(key: string, asset: string) {
    if (photos.some((a) => a.id === asset)) {
      select(key);
      change(assign(m, key, asset));
    }
  }
  const photoStart = !s.figures.length && s.camera.mode === "photo";
  const mismatch = s.expectedCount && s.expectedCount !== s.figures.length;
  const issue =
    s.origin.kind === "photo" && !available(s.origin.assetId)
      ? "Restore the original pose photo or extract a replacement."
      : !s.figures.length
        ? "Add a mannequin to start posing."
        : mismatch
          ? "Match the requested count or choose Auto."
          : s.figures.some((x) => !get(x.id))
            ? "Assign a different portrait to each figure."
            : !Mapped.safeParse(m).success
              ? "Check the camera, pose and directions."
              : "";
  return (
    <Dialog
      className="pose-editor"
      title="Direct the pose"
      close={() => {
        if (canDiscard()) close();
      }}
    >
      {selectedPhoto && !photo && (
        <p role="alert">
          Pose photo unavailable.{" "}
          <button onClick={reload}>Refresh library</button>
        </p>
      )}
      <fieldset disabled={busy}>
        <div className="pose-controls">
          <button
            onClick={() => {
              if (discard()) replace(scratch());
            }}
          >
            Start blank
          </button>
          <label>
            People
            <select
              value={s.expectedCount ?? ""}
              onChange={(e) =>
                update({ expectedCount: +e.target.value || undefined })
              }
            >
              <option value="">Auto</option>
              {[1, 2, 3].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            Pose photo
            <select
              value={photo}
              onChange={(e) => {
                pick(e.target.value);
                report("");
              }}
            >
              <option value="">Choose photo</option>
              {sources.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <button disabled={!photo} onClick={() => void extract()}>
            {error ? "Retry" : "Extract pose"}
          </button>
          <label>
            Upload pose
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void extract(file);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </fieldset>
      {busy && (
        <p role="status">
          Finding people…{" "}
          <button
            onClick={() => {
              version.current++;
              working(false);
            }}
          >
            Cancel
          </button>
        </p>
      )}
      {error && <p role="status">{error}</p>}
      {warning && <p role="status">{warning}</p>}
      {extra && (
        <div className="row">
          <button onClick={() => syncSource(m)}>Keep previous pose</button>
          {extra.candidates.map((c, i) => (
            <button
              key={c.id}
              onClick={() =>
                importPhoto({
                  ...extra,
                  warnings: [],
                  candidates: extra.candidates.filter((x) => x !== c),
                })
              }
            >
              Remove candidate {i + 1} ·{" "}
              {Math.round(
                100 *
                  (c.joints.find((x) => x && x.confidence >= 0.5)?.x ??
                    c.joints.find(Boolean)?.x ??
                    0),
              )}
              % across
            </button>
          ))}
        </div>
      )}
      <button aria-expanded={!collapsed} onClick={() => collapse(!collapsed)}>
        {collapsed ? "Show controls" : "Hide controls"}
      </button>
      <fieldset
        className={collapsed ? "pose-layout collapsed" : "pose-layout"}
        disabled={busy || !!extra}
      >
        <PoseViews
          objectId={objectId}
          flush={() => (flush.current ? flush.current() : s)}
          objectReport={objectReport}
          scene={s}
          selected={id}
          select={select}
          joint={joint}
          choose={choose}
          update={update}
          limit={limit}
          drop={bind}
        />
        <div className="pose-tray">
          <div className="row">
            <button disabled={!past.length} onClick={undo}>
              Undo
            </button>
            <button onClick={() => replace(initial)}>Reset</button>
            {photoStart && (
              <label>
                Place by
                <select value={anchor} onChange={(e) => place(+e.target.value)}>
                  {names.map((name, i) => (
                    <option key={i} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              disabled={s.figures.length === 3}
              onClick={() => {
                const empty = !s.figures.length;
                const t = template(
                  labels.find((l) => !s.figures.some((x) => x.label === l))!,
                  s,
                  empty ? 0.5 : s.figures.length === 1 ? 0.77 : 0.23,
                  photoStart ? anchor : -1,
                );
                update({ figures: [...s.figures, t] });
                select(t.id);
                choose(photoStart ? anchor : 15);
                limit(false);
              }}
            >
              {photoStart ? "Add mannequin to this photo" : "Add figure"}
            </button>
          </div>
          <ObjectControls
            scene={s}
            id={objectId}
            select={pickObject}
            error={objectError}
            report={objectReport}
            flush={flush}
            commit={(scene) => change({ ...m, scene })}
          />
          {s.figures.map((x) => (
            <button
              key={x.id}
              className="pose-person"
              aria-pressed={x.id === id}
              onClick={() => select(x.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                bind(x.id, e.dataTransfer.getData("text/plain"));
              }}
            >
              <strong style={{ color: colors[x.label] }}>{x.label}</strong>
              {get(x.id) && <img src={get(x.id)!.imageUrl} alt="" />}
              {get(x.id)?.name ?? "Unassigned"}
            </button>
          ))}
          {f && (
            <>
              <div className="row">
                <button
                  onClick={() => {
                    const figures = s.figures.filter((x) => x !== f);
                    change({ ...assign(m, id), scene: { ...s, figures } });
                    select(figures[0]?.id ?? "");
                  }}
                >
                  Delete figure
                </button>
              </div>
              <FigureControls
                f={f}
                scene={s}
                joint={joint}
                choose={choose}
                limit={limit}
                unreachable={unreachable}
                changeRig={(rig) =>
                  update({
                    figures: s.figures.map((x) =>
                      x === f ? { ...f, rig } : x,
                    ),
                  })
                }
              />
              <h3>Portrait for {f.label}</h3>
              <div className="row">
                {photos.map((a) => (
                  <button
                    key={a.id}
                    draggable
                    onDragStart={(e) =>
                      e.dataTransfer.setData("text/plain", a.id)
                    }
                    aria-pressed={a.id === b?.characterAssetId}
                    onClick={() => bind(id, a.id)}
                  >
                    <img alt="" src={a.imageUrl} />
                    {a.name}
                  </button>
                ))}
              </div>
              {!photos.length && (
                <small>Upload character photos in the library.</small>
              )}
              {b && (
                <>
                  <div className="row">
                    <button onClick={() => change(assign(m, id))}>
                      Remove portrait
                    </button>
                    {s.figures
                      .filter((x) => x.id !== id && get(x.id))
                      .map((x) => (
                        <button
                          key={x.id}
                          onClick={() => bind(id, get(x.id)!.id)}
                        >
                          Swap with {x.label}
                        </button>
                      ))}
                  </div>
                  <small>Leave blank to preserve each trait.</small>
                  {(["face", "hair", "body", "outfit"] as const).map((t) => (
                    <label key={t}>
                      {t}
                      <input
                        maxLength={120}
                        value={b.overrides?.[t] ?? ""}
                        placeholder="Preserve"
                        onChange={(e) =>
                          change({
                            ...m,
                            bindings: bindings.map((x) =>
                              x === b
                                ? {
                                    ...x,
                                    overrides: {
                                      ...x.overrides,
                                      [t]: e.target.value || undefined,
                                    },
                                  }
                                : x,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                </>
              )}
            </>
          )}
          {issue && <small role="status">{issue}</small>}
          <button
            className="primary"
            disabled={!!issue}
            onClick={() => {
              const scene = flush.current?.();
              if (!scene) return;
              const next = Mapped.parse({ ...m, scene });
              if (value && equivalent(value, next)) close();
              else save(next);
            }}
          >
            Use pose
          </button>
        </div>
      </fieldset>
    </Dialog>
  );
}
