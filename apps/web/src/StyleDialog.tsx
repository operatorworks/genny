import { useState } from "react";
import { StyleSelection, type SavedPrompt } from "@genny/contracts";
import { api, ApiError } from "./api.js";
import { Dialog } from "./Dialog.js";
import {
  DescriptionWorkspace,
  type DescriptionProps,
} from "./DescribePanel.js";
import { PromptEditor, type Library } from "./ReferenceLibrary.js";
import { stylePresets } from "./stylePresets.js";

const views = ["Presets", "My styles", "Custom", "From image"] as const;
export type StyleView = (typeof views)[number];
export type StyleControls = {
  show: (view: StyleView) => void;
  apply: (style?: StyleSelection) => void;
};
export function StyleRow({
  value,
  locked,
  show,
  apply,
}: StyleControls & { value?: StyleSelection; locked: boolean }) {
  return (
    <section className="style-row" aria-label="Art style">
      <strong>Art style</strong> · {value?.name ?? "None"}
      {value && <p>{value.text}</p>}
      {!locked && (
        <>
          <div className="quick-styles">
            {stylePresets.slice(0, 4).map((s) => {
              const selected = s.name === value?.name && s.text === value.text;
              return (
                <button
                  key={s.name}
                  aria-label={s.name}
                  aria-pressed={selected}
                  onClick={() => apply(s)}
                >
                  {selected ? "✓ " : ""}
                  {s.name.replace("Magic: The Gathering — ", "MTG · ")}
                </button>
              );
            })}
          </div>
          <div className="row">
            <button onClick={() => show("Presets")}>
              {value ? "Change" : "All styles"}
            </button>
            <button className="extract" onClick={() => show("From image")}>
              Extract from image
            </button>
            {value && <button onClick={() => apply()}>Clear style</button>}
          </div>
        </>
      )}
    </section>
  );
}

type Refresh = () => Promise<void>;
export function useStyleSave(
  remember: (p: SavedPrompt) => void,
  refresh: Refresh,
) {
  const [pending, setPending] = useState<StyleSelection>();
  const [uncertain, setUncertain] = useState<StyleSelection>();
  const [message, report] = useState("");
  async function create(value: StyleSelection) {
    if (
      pending ||
      (uncertain &&
        !confirm(
          "The previous save may still complete. Create a possible duplicate?",
        ))
    )
      return;
    setPending(value);
    report("");
    try {
      const record = await api<SavedPrompt>("prompts", {
        ...value,
        role: "style",
      });
      remember(record);
      setUncertain(undefined);
      report("Saved to My styles.");
      await refresh().catch(() =>
        report("Saved to My styles. Library refresh failed."),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) report(e.message);
      else {
        setUncertain(value);
        void refresh().catch(() => {});
      }
    } finally {
      setPending(undefined);
    }
  }
  return {
    pending,
    uncertain,
    create,
    message,
    resolve: () => setUncertain(undefined),
    clearNotice: () => report(""),
  };
}

export function StyleDialog({
  view,
  show,
  apply,
  blocked,
  close,
  library,
  refresh,
  saving,
  ...description
}: StyleControls &
  Pick<DescriptionProps, "state" | "reviews" | "jobs" | "reload"> & {
    view: StyleView;
    blocked: boolean;
    close: () => void;
    library: Library;
    refresh: Refresh;
    saving: ReturnType<typeof useStyleSave>;
  }) {
  const [custom, setCustom] = useState<StyleSelection>(
    saving.uncertain ?? saving.pending ?? { name: "Custom style", text: "" },
  );
  const [editing, edit] = useState<SavedPrompt>();
  const [busy, working] = useState(false);
  const [message, report] = useState("");
  const parsed = StyleSelection.safeParse(custom);
  const styles = library.prompts.filter(
    (p) => p.role === "style" && (!p.archived || editing?.id === p.id),
  );
  function customize({ name, text }: StyleSelection) {
    setCustom({ name, text });
    show("Custom");
  }
  async function save(action?: () => Promise<unknown>) {
    working(true);
    report("");
    try {
      await action?.();
      await refresh();
    } catch (e) {
      report((e as Error).message);
    } finally {
      working(false);
    }
  }
  const uncertain = saving.uncertain;
  return (
    <Dialog title="Art style" close={close} className="style-picker">
      <div className="row">
        {views.map((v) => (
          <button key={v} aria-pressed={view === v} onClick={() => show(v)}>
            {v}
          </button>
        ))}
      </div>
      {blocked && (
        <p>
          Review or save a style here. Applying requires an editable ordinary
          draft.
        </p>
      )}
      {uncertain && (
        <p role="alert">
          Save unconfirmed for {uncertain.name}. Check My styles for possible
          matches before saving again.{" "}
          <button onClick={() => void save()}>Refresh library</button>
        </p>
      )}
      {saving.message && <p role="status">{saving.message}</p>}
      {message && !editing && <p role="alert">{message}</p>}
      {view === "Custom" ? (
        <>
          <label>
            Style name
            <input
              value={custom.name}
              onChange={(e) => {
                saving.clearNotice();
                setCustom({ ...custom, name: e.target.value });
              }}
            />
          </label>
          <label>
            Style description
            <textarea
              rows={6}
              value={custom.text}
              onChange={(e) => {
                saving.clearNotice();
                setCustom({ ...custom, text: e.target.value });
              }}
            />
          </label>
          {!parsed.success && (
            <small>
              Enter a name (1–120 characters) and technique (1–2048 characters).
            </small>
          )}
          <div className="row">
            <button
              className="primary"
              disabled={blocked || !parsed.success}
              onClick={() => apply(parsed.data)}
            >
              Apply style
            </button>
            <button
              disabled={!parsed.success || !!saving.pending}
              onClick={() => parsed.success && void saving.create(parsed.data)}
            >
              Save as new
            </button>
          </div>
        </>
      ) : view === "From image" ? (
        <DescriptionWorkspace
          {...description}
          assets={library.assets}
          prompts={library.prompts}
          blocked={blocked}
          styleActions={{ apply, customize }}
        />
      ) : (
        <>
          {view === "My styles" && !styles.length && (
            <p>Save a custom or extracted style to reuse it here.</p>
          )}
          <div className="style-grid">
            {(view === "Presets" ? stylePresets : styles).map((s) => {
              const record = "id" in s ? s : undefined;
              const match =
                record &&
                uncertain &&
                s.name.trim() === uncertain.name &&
                s.text.trim() === uncertain.text;
              return (
                <article key={record?.id ?? s.name}>
                  {record && editing?.id === record.id ? (
                    <PromptEditor
                      {...{ editing, save, busy, message, report }}
                      close={() => edit(undefined)}
                    />
                  ) : (
                    <>
                      {match && (
                        <strong className="ready">Possible match</strong>
                      )}
                      <button
                        className="style-choice"
                        disabled={
                          blocked ||
                          !StyleSelection.safeParse({
                            name: s.name,
                            text: s.text,
                          }).success
                        }
                        onClick={() => {
                          if (match) saving.resolve();
                          apply(s);
                        }}
                      >
                        <strong>{s.name}</strong>
                        <span>{s.text}</span>
                      </button>
                      <div className="row">
                        <button onClick={() => customize(s)}>Customize</button>
                        {record && (
                          <>
                            <button
                              disabled={busy || !!editing}
                              onClick={() => {
                                report("");
                                edit(record);
                              }}
                            >
                              Edit prompt
                            </button>
                            <button
                              disabled={busy}
                              onClick={() =>
                                void save(() =>
                                  api(
                                    "prompts/" + record.id,
                                    { archived: true },
                                    undefined,
                                    "PATCH",
                                  ),
                                )
                              }
                            >
                              Archive
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </Dialog>
  );
}
