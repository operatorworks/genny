import { Mapped, Extraction, type Asset } from "@genny/contracts";
import { useState, useRef, useEffect } from "react";
import { api } from "./api.js";
import { Dialog } from "./Dialog.js";
import { PoseCanvas, colors } from "./PoseCanvas.js";
import {
  assign,
  detected,
  labels,
  move,
  names,
  scratch,
  template,
  transition,
  type Figure,
  type History,
} from "./poseDraft.js";
function sourceId({ scene: { origin } }: Mapped) {
  return origin.kind === "photo" ? origin.assetId : "";
}
export function PoseEditor({
  value,
  assets,
  save,
  close,
  reload,
}: {
  value?: Mapped;
  assets: Asset[];
  save: (m: Mapped) => void;
  close: () => void;
  reload: () => void;
}) {
  const [collapsed, collapse] = useState(false);
  const [initial] = useState(() => value ?? scratch());
  const [history, set] = useState<History>({ now: initial, past: [] });
  const [selection, select] = useState(initial.scene.figures[0].id),
    [joint, choose] = useState(15);
  const [selectedPhoto, pick] = useState(sourceId(initial));
  const sources = assets.filter((a) => a.role === "pose" && !a.archived);
  const available = (assetId: string) => sources.some((a) => a.id === assetId);
  const photo = available(selectedPhoto) ? selectedPhoto : "";
  const [warning, warn] = useState("");
  const [error, report] = useState(""),
    [busy, working] = useState(false),
    [extra, resolve] = useState<Extraction>();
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
    id = f.id,
    b = bindings.find((x) => x.figureId === id),
    p = f.joints[joint];
  const photos = assets.filter((a) => !a.archived && a.role === "character");
  const get = (key: string) =>
    photos.find(
      (a) =>
        a.id === bindings.find((x) => x.figureId === key)?.characterAssetId,
    );
  function change(next: Mapped, record = true) {
    if (busy || extra) return;
    set((h) => transition(h, next, record));
  }
  function update(patch: Partial<typeof s>) {
    change({ ...m, scene: { ...s, ...patch } });
  }
  function figure(next: Figure, record = true) {
    change(
      {
        ...m,
        scene: {
          ...s,
          figures: s.figures.map((x) => (x.id === next.id ? next : x)),
        },
      },
      record,
    );
  }
  function syncSource(next: Mapped) {
    pick(sourceId(next));
    report("");
    warn("");
    resolve(undefined);
  }
  function replace(next: Mapped) {
    syncSource(next);
    select(next.scene.figures[0].id);
    set((h) => transition(h, next));
  }
  function undo() {
    const previous = past[past.length - 1];
    syncSource(previous);
    set({ now: previous, past: past.slice(0, -1) });
  }
  function discard() {
    return (
      (!value && !past.length && !extra) ||
      confirm("Discard current pose edits and portrait assignments?")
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
      if (result.candidates.length > 3) resolve(result);
      else replace(detected(result, s.expectedCount));
      warn(result.warnings.join(" "));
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
  const mismatch = s.expectedCount && s.expectedCount !== s.figures.length;
  const issue =
    s.origin.kind === "photo" && !available(s.origin.assetId)
      ? "Restore the original pose photo or extract a replacement."
      : mismatch
        ? "Match the requested count or choose Auto."
        : s.figures.some((x) => !get(x.id))
          ? "Assign a different portrait to each figure."
          : !Mapped.safeParse(m).success
            ? "Restore shoulders and hips and check directions."
            : "";
  return (
    <Dialog
      className="pose-editor"
      title="Direct the pose"
      close={() => {
        if (!past.length || confirm("Discard pose changes?")) close();
      }}
    >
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
                replace(
                  detected(
                    {
                      ...extra,
                      candidates: extra.candidates.filter((x) => x !== c),
                    },
                    s.expectedCount,
                  ),
                )
              }
            >
              Remove candidate {i + 1} ·{" "}
              {Math.round(100 * (c.joints[0]?.x ?? c.joints[11]?.x ?? 0))}%
              across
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
        <PoseCanvas
          scene={s}
          selected={id}
          select={select}
          joint={joint}
          choose={choose}
          change={figure}
          drop={bind}
        />
        <div className="pose-tray">
          <div className="row">
            <button disabled={!past.length} onClick={undo}>
              Undo
            </button>
            <button onClick={() => replace(initial)}>Reset</button>
            <button
              disabled={s.figures.length === 3}
              onClick={() => {
                const t = template(
                  labels.find((l) => !s.figures.some((x) => x.label === l))!,
                  s.figures.length === 1 ? 0.77 : 0.23,
                );
                update({
                  figures: [...s.figures, t],
                  order: [...s.order, t.id],
                });
                select(t.id);
              }}
            >
              Add figure
            </button>
          </div>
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
          <div className="row">
            <button
              onClick={() =>
                update({ order: [...s.order.filter((k) => k !== id), id] })
              }
            >
              Bring forward
            </button>
            <button
              onClick={() =>
                update({ order: [id, ...s.order.filter((k) => k !== id)] })
              }
            >
              Send back
            </button>
            <button
              disabled={s.figures.length < 2}
              onClick={() =>
                change({
                  ...assign(m, id),
                  scene: {
                    ...s,
                    figures: s.figures.filter((x) => x.id !== id),
                    order: s.order.filter((k) => k !== id),
                  },
                })
              }
            >
              Delete figure
            </button>
          </div>
          <label>
            Move
            <select value={joint} onChange={(e) => choose(+e.target.value)}>
              <option value="-1">Whole figure</option>
              {names.map((n, i) => (
                <option key={i} value={i}>
                  {n}
                  {!f.joints[i]?.visible ? " · hidden" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="row">
            {["←", "↑", "↓", "→"].map((arrow, i) => (
              <button
                key={i}
                disabled={joint !== -1 && !p?.visible}
                aria-label={"Nudge " + arrow}
                onClick={() =>
                  figure(
                    move(
                      f,
                      joint,
                      [-1, 0, 0, 1][i] / s.width,
                      [0, -1, 1, 0][i] / s.height,
                    ),
                  )
                }
              >
                {arrow}
              </button>
            ))}
            {joint >= 0 && (
              <button
                onClick={() =>
                  figure({
                    ...f,
                    joints: f.joints.map((q, i) =>
                      i !== joint
                        ? q
                        : {
                            x: q?.x ?? 0.5,
                            y: q?.y ?? 0.5,
                            confidence: 1,
                            visible: !q?.visible,
                            edited: true,
                          },
                    ),
                  })
                }
              >
                {p?.visible ? "Hide joint" : "Restore joint"}
              </button>
            )}
          </div>
          <h3>Portrait for {f.label}</h3>
          <div className="row">
            {photos.map((a) => (
              <button
                key={a.id}
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", a.id)}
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
                    <button key={x.id} onClick={() => bind(id, get(x.id)!.id)}>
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
          {issue && <small role="status">{issue}</small>}
          <button
            className="primary"
            disabled={!!issue}
            onClick={() => save(Mapped.parse(m))}
          >
            Use pose
          </button>
        </div>
      </fieldset>
    </Dialog>
  );
}
