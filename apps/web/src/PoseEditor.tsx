import { ObjectControls, type Flush } from "./ObjectControls.js";
import {
  Mapped,
  type PoseDraft,
  Extraction,
  type Asset,
} from "@genny/contracts";
import { useState, useRef, useEffect, useImperativeHandle } from "react";
import { PhotoFit } from "./PhotoFit.js";
import { PhotoPicker, posePhoto } from "./PhotoPicker.js";
import { type PoseIntent, writePose, listPoses } from "./SavedPoses.js";
import { CreatePose, DraftScene, Asset as AssetSchema } from "@genny/contracts";
import { api, ApiError } from "./api.js";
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
  intent,
  remember,
  refresh,
  value,
  assets,
  save,
  close,
}: {
  canLeave: React.RefObject<(() => boolean) | null>;
  intent: PoseIntent;
  remember: (a: Asset) => void;
  refresh: () => Promise<void>;
  value?: Mapped;
  assets: Asset[];
  save: (m: Mapped) => void;
  close: () => void;
}) {
  const [unreachable, limit] = useState(false),
    [anchor, place] = useState(0);
  const [collapsed, collapse] = useState(false);
  const [initial] = useState<PoseDraft>(() =>
    "pose" in intent
      ? { scene: intent.pose.scene, bindings: [] }
      : (value ?? scratch()),
  );
  const [saved, setSaved] = useState(
    intent.kind === "edit" ? intent.pose : undefined,
  );
  const [title, name] = useState(saved?.name ?? "");
  const [saving, writing] = useState(false),
    [notice, notify] = useState(""),
    [conflict, stale] = useState(false);
  const createId = useRef(crypto.randomUUID());
  const [picker, showPicker] = useState(false),
    [restore, offer] = useState<Asset>(),
    [retry, setRetry] = useState<Asset>();
  const [refreshError, failedRefresh] = useState(false);
  function reload() {
    void refresh().then(
      () => failedRefresh(false),
      () => failedRefresh(true),
    );
  }
  const [history, set] = useState<History>({ now: initial, past: [] });
  const [selection, setSelection] = useState(
      initial.scene.figures[0]?.id ?? "",
    ),
    [lastJoint, rememberJoint] = useState(15),
    [body, setBody] = useState(false);
  const [fitting, setFitting] = useState(initial.scene.origin.kind === "photo");
  const [marking, mark] = useState<ReturnType<typeof template>>();
  const joint = body ? -1 : lastJoint;
  function choose(i: number) {
    setBody(i === -1);
    if (i >= 0) rememberJoint(i);
  }
  const shortcuts = useRef<((key: string, step: number) => boolean) | null>(
    null,
  );
  function select(id: string) {
    pickObject("");
    objectReport("");
    setSelection(id);
    limit(false);
  }

  const sources = assets.filter((a) => a.role === "pose" && !a.archived);
  const available = (assetId: string) => sources.some((a) => a.id === assetId);

  const [sceneWarning, warn] = useState("");
  const [error, report] = useState(""),
    [busy, working] = useState(false),
    [extra, resolve] = useState<Extraction>();
  const warning = extra ? extra.warnings.join(" ") : sceneWarning;
  const flush = useRef<Flush>(null);
  const [objectId, pickObject] = useState(""),
    [objectError, objectReport] = useState("");
  const confirmed = useRef<PoseDraft>(undefined);
  const version = useRef(0);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  const { now: m, past } = history,
    { scene: s, bindings } = m;
  const selectedPhoto = sourceId(m);
  const photo = available(selectedPhoto) ? selectedPhoto : "";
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
    if (saving) return false;
    const dirty =
      marking ||
      extra ||
      objectError ||
      title !== (saved?.name ?? "") ||
      JSON.stringify(DraftScene.parse(s)) !==
        JSON.stringify(DraftScene.parse(saved?.scene ?? initial.scene)) ||
      JSON.stringify(bindings) !== JSON.stringify(initial.bindings);
    return !dirty || confirm("Discard pose changes?");
  }
  useImperativeHandle(canLeave, () => canDiscard);
  function change(next: PoseDraft) {
    if (busy || saving || extra) return;
    notify("");
    set((h) => transition(h, next));
  }
  function update(patch: SceneEdit) {
    change({ ...m, scene: editScene(s, patch) });
  }
  function clearFeedback() {
    offer(undefined);
    setRetry(undefined);
    report("");
    resolve(undefined);
  }
  function replace(next: PoseDraft) {
    setFitting(next.scene.origin.kind === "photo");
    setBody(false);
    clearFeedback();
    warn("");
    select(next.scene.figures[0]?.id ?? "");
    notify("");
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
    if (sourceId(previous) !== selectedPhoto)
      setFitting(previous.scene.origin.kind === "photo");
    clearFeedback();
    warn("");
    select(
      previous.scene.figures.find((x) => x.id === id)?.id ??
        previous.scene.figures[0]?.id ??
        "",
    );
    notify("");
    set({ now: previous, past: past.slice(0, -1) });
  }
  function discard() {
    return (
      (!value &&
        !past.length &&
        !extra &&
        !objectError &&
        !("pose" in intent)) ||
      confirm("Discard current pose edits, objects and portrait assignments?")
    );
  }
  useEffect(() => {
    if (intent.kind === "photo") void extract(intent.asset, false, true);
  }, []);
  async function extract(
    source: Asset | File,
    restoring = false,
    alreadyConfirmed = false,
  ) {
    if (saving || busy || (!alreadyConfirmed && !discard())) return;
    confirmed.current = m;
    const token = ++version.current;
    working(true);
    clearFeedback();
    showPicker(false);
    let resolved = false;
    try {
      const asset = await posePhoto(source, restoring);
      if (token !== version.current) return;
      const assetId = asset.id;
      resolved = true;

      setRetry(asset);
      if (source instanceof File || source.role === "image") {
        remember(asset);
        reload();
      }
      const result = Extraction.parse(
        await api("pose/extract", { assetId, expectedCount: s.expectedCount }),
      );
      if (token !== version.current) return;
      if (result.origin.assetId !== assetId)
        throw Error("Pose result does not match this photo.");
      if (result.candidates.length > 3) {
        resolve(result);
      } else importPhoto(result);
    } catch (e) {
      if (token !== version.current) return;
      if (!resolved && !(source instanceof File)) {
        if (e instanceof ApiError && e.status === 409 && e.code === "restore") {
          offer(source);
          return;
        }
        setRetry(source);
      }
      report(
        e instanceof ApiError && e.code === "pose_busy"
          ? "Finishing the previous photo. Retry shortly."
          : (e as Error).message,
      );
    } finally {
      if (token === version.current) working(false);
    }
  }
  async function persist(copy = false) {
    const scene = flush.current?.();
    if (!scene) return;
    const current = copy ? undefined : saved;
    const input = CreatePose.safeParse({
      id: current?.id ?? createId.current,
      name: title,
      scene,
    });
    if (!input.success) {
      notify("Enter a pose name and match the number of figures to People.");
      return;
    }
    writing(true);
    notify("");
    try {
      const record = await writePose(
        current
          ? {
              original: current,
              change: { name: input.data.name, scene: input.data.scene },
            }
          : input.data,
      );
      setSaved(record);
      name(record.name);
      createId.current = crypto.randomUUID();
      stale(false);
      notify("Saved to Library. Portrait assignments stay in this editor.");
    } catch (e) {
      notify((e as Error).message);
      const collided = e instanceof ApiError && e.code === "conflict";
      if (collided && !current) createId.current = crypto.randomUUID();
      stale(collided);
    } finally {
      writing(false);
    }
  }
  async function reloadPose() {
    if (
      !saved ||
      !confirm(
        "Replace the editor and portrait assignments with the latest saved pose?",
      )
    )
      return;
    writing(true);
    try {
      const latest = (await listPoses()).find((p) => p.id === saved.id);
      if (!latest) throw Error("Pose unavailable.");
      replace({ scene: latest.scene, bindings: [] });
      setSaved(latest);
      name(latest.name);
      stale(false);
      notify("");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      writing(false);
    }
  }
  async function restoreSource() {
    if (s.origin.kind !== "photo") return;
    writing(true);
    try {
      const asset = AssetSchema.parse(
        await api(
          "assets/" + s.origin.assetId,
          { archived: false },
          undefined,
          "PATCH",
        ),
      );
      remember(asset);
      reload();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      writing(false);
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
          {assets.some(
            (a) => a.id === sourceId(m) && a.archived && a.role === "pose",
          ) && (
            <button
              disabled={saving || busy}
              onClick={() => void restoreSource()}
            >
              Restore original photo
            </button>
          )}
          <button onClick={reload}>Refresh library</button>
        </p>
      )}
      {refreshError && (
        <p role="alert">
          Library refresh failed.{" "}
          <button onClick={reload}>Refresh library</button>
        </p>
      )}
      <fieldset disabled={busy || saving}>
        <div className="pose-controls">
          <button
            onClick={() => {
              if (discard()) {
                replace(scratch());
              }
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
          <button aria-expanded={picker} onClick={() => showPicker(!picker)}>
            From photo…
          </button>
          {error && retry && retry.id !== photo && (
            <span aria-label="Retry photo" data-id={retry.id}>
              Retry photo · {retry.name}
            </span>
          )}
          {photo && (
            <span aria-label="Pose photo" data-id={photo}>
              {sources.find((a) => a.id === photo)?.name}
            </span>
          )}
          {error && retry ? (
            <button
              onClick={() =>
                void extract(retry, false, confirmed.current === m)
              }
            >
              Retry
            </button>
          ) : (
            <button
              disabled={!photo}
              onClick={() => void extract(sources.find((a) => a.id === photo)!)}
            >
              Extract pose
            </button>
          )}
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
        {picker && (
          <PhotoPicker assets={assets} choose={(a) => void extract(a)} />
        )}
        {restore && (
          <p role="alert">
            The pose photo was archived.{" "}
            <button
              onClick={() =>
                void extract(restore, true, confirmed.current === m)
              }
            >
              Restore and extract
            </button>{" "}
            <button onClick={() => offer(undefined)}>Cancel</button>
          </p>
        )}
      </fieldset>
      {busy && (
        <p role="status">
          Finding people…{" "}
          <button
            onClick={() => {
              version.current++;
              setRetry(undefined);
              working(false);
            }}
          >
            Cancel
          </button>
        </p>
      )}
      {error && <p role="status">{error}</p>}
      {warning && <p role="status">{warning}</p>}
      {extra && !busy && (
        <div className="row">
          <button onClick={() => clearFeedback()}>Keep previous pose</button>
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
        onKeyDown={(e) => {
          if (
            busy ||
            saving ||
            extra ||
            e.defaultPrevented ||
            (e.target as Element).closest(
              "input,textarea,select,[contenteditable],.solid-controls",
            )
          )
            return;
          const key = e.key.toLowerCase();
          if ((e.metaKey || e.ctrlKey) && key === "z" && !e.shiftKey) {
            if (past.length) undo();
          } else if (e.metaKey || e.ctrlKey || e.altKey) return;
          else if (key === "m") {
            if (!e.repeat) setBody(!body);
          } else if (!f || !shortcuts.current?.(key, e.shiftKey ? 8 : 1))
            return;
          e.preventDefault();
        }}
        className={collapsed ? "pose-layout collapsed" : "pose-layout"}
        disabled={busy || saving || !!extra}
      >
        <PoseViews
          fitting={fitting}
          setFitting={setFitting}
          mark={
            photo && s.camera.mode === "photo"
              ? () => {
                  if (!flush.current?.()) return;
                  mark(f ?? template("A", s));
                }
              : undefined
          }
          lastJoint={lastJoint}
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
                fitting={fitting}
                shortcuts={shortcuts}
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
          <label>
            Pose name
            <input
              maxLength={120}
              value={title}
              onChange={(e) => {
                name(e.target.value);
                notify("");
              }}
            />
          </label>
          <div className="row">
            <button onClick={() => void persist()}>
              {saved ? "Update saved pose" : "Save to Library"}
            </button>
            {(saved || conflict) && (
              <button onClick={() => void persist(true)}>Save as copy</button>
            )}
            {conflict && saved && (
              <button onClick={() => void reloadPose()}>
                Reload saved pose
              </button>
            )}
          </div>
          {notice && <p role="status">{notice}</p>}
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
      {marking && photo && (
        <PhotoFit
          figure={marking}
          assetId={photo}
          width={s.width}
          height={s.height}
          cancel={() => mark(undefined)}
          apply={(rig) => {
            const figure = { ...marking, rig };
            const scene = flush.current?.();
            if (!scene) return;
            change({
              ...m,
              scene: {
                ...scene,
                figures: scene.figures.length
                  ? scene.figures.map((x) => (x.id === figure.id ? figure : x))
                  : [figure],
              },
            });
            select(figure.id);
            choose(23);
            setFitting(true);
            warn("");
            mark(undefined);
          }}
        />
      )}
    </Dialog>
  );
}
