import {
  Directives,
  roles,
  base,
  turbo,
  imageUrl,
  type RecipeDraft,
  type QualifiedProfile,
  type Command,
  type Batch,
  type Preview,
} from "@genny/contracts";
import { useState } from "react";
import type { Library } from "./ReferenceLibrary.js";
import { api, ApiError } from "./api.js";

export type Editing = {
  draft: RecipeDraft;
  kind: Command["kind"];
  parent?: string;
  instruction: string;
  source?: string;
};
export function Composer({
  edit,
  update,
  library,
  open,
  profiles,
  done,
  reset,
}: {
  edit: Editing;
  update: (e: Editing) => void;
  library: Library;
  open: () => void;
  profiles: QualifiedProfile[];
  done: (b: Batch) => void;
  reset: () => void;
}) {
  const [review, setReview] = useState<{
    edit: Editing;
    command: Command;
    preview: Preview;
    key: string;
  }>();
  const [message, report] = useState(""),
    [busy, working] = useState(false);
  const { kind, draft, instruction, parent } = edit;
  const preview = review?.edit === edit ? review.preview : undefined;
  const change = (patch: Partial<RecipeDraft>) => {
    report("");
    update({ ...edit, draft: { ...draft, ...patch } });
  };
  const count = roles.flatMap((r) => draft[r]).length;
  const total = count + Number(!!parent);
  const profile = profiles.find(
    (p) => p.model === draft.model && p.count === total,
  );
  const switchToBase =
    draft.model === turbo &&
    total > 0 &&
    !profile?.available &&
    profiles.some((p) => p.model === base && p.count === total && p.available);
  const issue =
    draft.directives && !Directives.safeParse(draft.directives).success
      ? "Give all four directions distinct text, up to 2048 characters each."
      : count > 9
        ? "Remove references to keep nine or fewer."
        : switchToBase
          ? "Turbo can’t use these images. Switch to base Qwen to keep your references."
          : !total && !draft.freeText.trim() && !draft.savedPromptIds.length
            ? "Write a prompt or add a reference."
            : kind === "refine" && !instruction.trim()
              ? "Describe the change to make."
              : !profile?.available
                ? (profile?.reason ??
                  "No qualified profile for these inputs. Change model or reference count.")
                : "";
  const locked = kind === "reroll";
  async function inspect() {
    const command: Command =
      kind === "grid"
        ? { kind, draft }
        : kind === "reroll"
          ? { kind, batchId: edit.source!, directives: draft.directives }
          : kind === "vary"
            ? { kind, draft, parentOutputId: parent! }
            : { kind, draft, parentOutputId: parent!, instruction };
    const result = await api<Preview>("preview", command);
    setReview({ edit, command, preview: result, key: crypto.randomUUID() });
  }
  async function act() {
    working(true);
    report("");
    try {
      if (preview && review) {
        const { directives, revision: expectedRevision, digest } = preview;
        done(
          await api<Batch>(
            "batches",
            { command: review.command, directives, expectedRevision, digest },
            review.key,
          ),
        );
        setReview(undefined);
      } else await inspect();
    } catch (e) {
      report((e as Error).message);
      if (e instanceof ApiError && e.status === 409) {
        setReview(undefined);
        try {
          await inspect();
        } catch (error) {
          report((error as Error).message);
        }
      }
    } finally {
      working(false);
    }
  }
  const directions = preview?.directives ??
    draft.directives ?? ["", "", "", ""];
  let ordinal = parent ? 1 : 0;
  return (
    <aside>
      <header>
        <h2>
          {
            {
              grid: "Compose",
              reroll: "Reroll",
              vary: "Variations",
              refine: "Refine",
            }[kind]
          }
        </h2>
        <button onClick={reset}>New +</button>
      </header>
      <fieldset disabled={busy || locked}>
        <label>
          Model
          <select
            value={draft.model}
            onChange={(e) =>
              change({ model: e.target.value as RecipeDraft["model"] })
            }
          >
            <option value={base}>Qwen Image 2.1</option>
            <option value={turbo}>Turbo · Evaluation only</option>
          </select>
        </label>
        <small>
          {profile?.available
            ? "● Ready · " + profile.settings?.width + " px"
            : (profile?.reason ?? "Profile unavailable")}
        </small>
        <label>
          Prompt
          <textarea
            placeholder="Describe the image you have in mind…"
            value={draft.freeText}
            onChange={(e) => change({ freeText: e.target.value })}
          />
        </label>
        {(kind === "refine" || (locked && instruction)) && (
          <label>
            Change instruction
            <textarea
              value={instruction}
              onChange={(e) => update({ ...edit, instruction: e.target.value })}
            />
          </label>
        )}
        <header>
          <strong>References · {9 - count} left</strong>
          <button onClick={open}>Manage library</button>
        </header>
        {parent && (
          <div className="chip">
            <img alt="" src={imageUrl(parent)} />1 · Parent
          </div>
        )}
        {(["savedPromptIds", ...roles] as const).map((r) =>
          draft[r].map((id, i) => {
            const ids = [...draft[r]],
              asset = library.assets.find((a) => a.id === id),
              prompt = library.prompts.find((p) => p.id === id);
            return (
              <div key={r + i} className="chip">
                {asset && <img alt="" src={asset.imageUrl} />}
                <span title={prompt?.text}>
                  {r === "savedPromptIds" ? "Prompt" : ++ordinal + " · " + r} /{" "}
                  {asset?.name ?? prompt?.name}
                </span>
                {i > 0 && (
                  <button
                    aria-label="Move earlier"
                    onClick={() => {
                      [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
                      change({ [r]: ids });
                    }}
                  >
                    ↑
                  </button>
                )}
                <button
                  aria-label="Remove"
                  onClick={() => {
                    ids.splice(i, 1);
                    change({ [r]: ids });
                  }}
                >
                  ×
                </button>
              </div>
            );
          }),
        )}
        {!locked &&
          (["pose", "character", "scene", "savedPromptIds"] as const).map(
            (key) => {
              const entries = (
                key === "savedPromptIds"
                  ? library.prompts
                  : library.assets.filter((a) => a.role === key)
              ).filter((a) => !a.archived && !draft[key].includes(a.id));
              if (!entries.length) return null;
              const label = {
                pose: "Pose",
                character: "Character",
                scene: "Scene",
                savedPromptIds: "Saved prompt",
              }[key];
              return (
                <div className="picker" key={key}>
                  <strong>{label}</strong>
                  <div className="choices">
                    {entries.map((a) => (
                      <button
                        type="button"
                        key={a.id}
                        aria-label={"Add " + label.toLowerCase() + " " + a.name}
                        disabled={
                          key === "savedPromptIds"
                            ? draft[key].length >= 64
                            : count >= 9
                        }
                        title={"text" in a ? a.text : a.name}
                        onClick={() => change({ [key]: [...draft[key], a.id] })}
                      >
                        {"imageUrl" in a && (
                          <img loading="lazy" alt="" src={a.imageUrl} />
                        )}
                        <span>{a.name}</span>
                        <b aria-hidden="true">+</b>
                      </button>
                    ))}
                  </div>
                </div>
              );
            },
          )}
        {!count &&
          !parent &&
          !library.assets.some(
            (a) => !a.archived && roles.some((role) => role === a.role),
          ) && (
            <small>
              Add character, pose or scene photos and saved prompts.
            </small>
          )}
      </fieldset>
      {kind !== "refine" && (
        <details>
          <summary>Variation directions</summary>
          <small>
            Leave all four blank for automatic directions, or fill in all four.
          </small>
          {directions.map((d, i) => (
            <textarea
              key={i}
              aria-label={"Direction " + (i + 1)}
              value={d}
              onChange={(e) => {
                const directives = [...directions];
                directives[i] = e.target.value;
                change({
                  directives: directives.some((d) => d.trim())
                    ? directives
                    : undefined,
                });
              }}
            />
          ))}
          <button onClick={() => change({ directives: undefined })}>
            Use automatic directions
          </button>
        </details>
      )}
      {preview && (
        <details open>
          <summary>Effective prompts</summary>
          {preview.effectivePrompts.map((p, i) => (
            <section key={i}>
              <p>{p}</p>
              <small>{preview.remainingBytes[i]} bytes left</small>
            </section>
          ))}
        </details>
      )}
      {issue && <small>{issue}</small>}
      {switchToBase && !locked && (
        <button
          className="switch-model"
          disabled={busy}
          onClick={() => change({ model: base })}
        >
          Use Qwen Image 2.1
        </button>
      )}
      {message && <p role="alert">{message}</p>}
      <button className="primary" disabled={!!issue || busy} onClick={act}>
        {busy
          ? "Working…"
          : preview
            ? kind === "refine"
              ? "Generate 1"
              : "Generate 4"
            : "Preview prompts"}
      </button>
    </aside>
  );
}
