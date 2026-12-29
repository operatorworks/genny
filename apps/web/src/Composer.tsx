import {
  roleName,
  imageIds,
  type Asset,
  type SavedPrompt,
} from "@genny/contracts";
import { applyCharacterProfile } from "./draft.js";
import { CastEditor, castIssues } from "./CastEditor.js";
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
  overflow?: string;
  kind: Command["kind"];
  parent?: string;
  instruction: string;
  source?: string;
};
export function Composer({
  edit,
  add,
  update,
  library,
  open,
  profiles,
  done,
  reset,
}: {
  edit: Editing;
  add: (entry: Asset | SavedPrompt) => string;
  update: (e: Editing) => void;
  library: Library;
  open: () => void;
  profiles: QualifiedProfile[];
  done: (b: Batch) => void;
  reset: () => void;
}) {
  const [pending, setPending] = useState<{
    edit: Editing;
    command: Command;
    preview: Preview;
    key: string;
    submitted: boolean;
    selection: string;
  }>();
  const [message, report] = useState(""),
    [busy, working] = useState(false);
  const { kind, draft, instruction, parent } = edit;
  const change = (patch: Partial<RecipeDraft>) => {
    report("");
    update({ ...edit, draft: { ...draft, ...patch } });
  };
  const count = roles.flatMap((r) => imageIds(draft, r)).length;
  const total = count + Number(!!parent);
  const profile = profiles.find(
    (p) => p.model === draft.model && p.count === total,
  );
  const switchToBase =
    draft.model === turbo &&
    total > 0 &&
    !profile?.available &&
    profiles.some((p) => p.model === base && p.count === total && p.available);
  const typedBytes =
    draft.cast &&
    new TextEncoder().encode(
      [
        draft.freeText,
        ...draft.cast.people,
        draft.cast.signature,
        ...draft.savedPromptIds.map(
          (id) => library.prompts.find((p) => p.id === id)?.text,
        ),
      ].join(""),
    ).byteLength;
  const castProblems = castIssues(draft);
  const issue =
    edit.overflow !== undefined
      ? "Shorten the main prompt to 2048 characters or replace it."
      : draft.directives && !Directives.safeParse(draft.directives).success
        ? "Give all four directions distinct text, up to 2048 characters each."
        : castProblems[0]
          ? castProblems[0]
          : count > 9
            ? "Remove references to keep nine or fewer."
            : switchToBase
              ? "Turbo can’t use these images. Switch to base Qwen to keep your references."
              : !total &&
                  !draft.freeText.trim() &&
                  !draft.savedPromptIds.length &&
                  !draft.cast
                ? "Write a prompt or add a reference."
                : kind === "refine" && !instruction.trim()
                  ? "Describe the change to make."
                  : !profile?.available
                    ? (profile?.reason ??
                      "No qualified profile for these inputs. Change model or reference count.")
                    : "";
  const locked = kind === "reroll";
  const selection = JSON.stringify([
    draft.savedPromptIds.map((id) => library.prompts.find((p) => p.id === id)),
    roles
      .flatMap((role) => imageIds(draft, role))
      .map((id) => library.assets.find((a) => a.id === id)),
    profile?.revision,
  ]);
  const prepared =
    pending?.edit === edit &&
    (pending.submitted || pending.selection === selection)
      ? pending
      : undefined;
  async function prepare() {
    const command: Command =
      kind === "grid"
        ? { kind, draft }
        : kind === "reroll"
          ? { kind, batchId: edit.source!, directives: draft.directives }
          : kind === "vary"
            ? { kind, draft, parentOutputId: parent! }
            : { kind, draft, parentOutputId: parent!, instruction };
    const result = await api<Preview>("preview", command);
    return {
      edit,
      command,
      preview: result,
      key: crypto.randomUUID(),
      selection,
      submitted: false,
    };
  }
  async function act(previewOnly = false) {
    working(true);
    report("");
    try {
      // Keep the same frozen request and key if the batch acknowledgement is lost.
      const request =
        prepared && (prepared.submitted || !previewOnly)
          ? prepared
          : await prepare();
      setPending({ ...request, submitted: request.submitted || !previewOnly });
      if (previewOnly) return;
      const {
        directives,
        revision: expectedRevision,
        digest,
      } = request.preview;
      const batch = await api<Batch>(
        "batches",
        { command: request.command, directives, expectedRevision, digest },
        request.key,
      );
      setPending(undefined);
      done(batch);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setPending(undefined);
      report((e as Error).message);
    } finally {
      working(false);
    }
  }
  const directions = draft.directives ?? ["", "", "", ""];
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
        <button disabled={busy} onClick={reset}>
          New +
        </button>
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
        <label htmlFor="main-prompt">Prompt</label>
        <textarea
          id="main-prompt"
          placeholder={
            draft.cast
              ? "Describe the setting and shared action (optional)…"
              : "Describe the image you have in mind…"
          }
          value={edit.overflow ?? draft.freeText}
          onChange={(e) =>
            update({
              ...edit,
              overflow:
                e.target.value.length > 2048 ? e.target.value : undefined,
              draft: {
                ...draft,
                freeText: e.target.value.length > 2048 ? "" : e.target.value,
              },
            })
          }
        />
        {!locked && (edit.overflow || draft.freeText) && (
          <div className="prompt-actions">
            <small>
              {(edit.overflow ?? draft.freeText).length} characters · stays in
              this draft until cleared
            </small>
            <button
              onClick={() => {
                update({
                  ...edit,
                  overflow: undefined,
                  draft: { ...draft, freeText: "" },
                });
                document.getElementById("main-prompt")?.focus();
              }}
            >
              Clear prompt
            </button>
          </div>
        )}
        {locked && (
          <small>
            Reroll reuses the saved batch. Choose Edit as draft to change the
            prompt.
          </small>
        )}
        <CastEditor
          draft={draft}
          assets={library.assets}
          locked={locked}
          onChange={(cast) => change({ cast })}
        />
        {draft.cast && profile && !locked && (
          <small>
            {typedBytes} bytes of text. People, scene, saved prompts,
            instructions and directions share a {profile.maxPromptBytes} byte
            limit per image. Preview to check the full size.
          </small>
        )}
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
          <button onClick={open}>Browse library</button>
        </header>
        {!locked && library.presets.some((p) => !p.archived) && (
          <label>
            Character profile
            <select
              value=""
              onChange={(e) => {
                const profile = library.presets.find(
                  (p) => p.id === e.target.value,
                );
                if (!profile) return;
                let result = applyCharacterProfile(draft, profile, library);
                if (
                  !result.error &&
                  result.conflicts.length &&
                  !window.confirm(
                    "Replace " +
                      result.conflicts.join(", ") +
                      " with profile values? Cancel to keep current choices.",
                  )
                )
                  result = applyCharacterProfile(draft, profile, library, true);
                if (result.error) report(result.error);
                else change(result.draft);
              }}
            >
              <option value="">Apply profile…</option>
              {library.presets
                .filter((p) => !p.archived)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {draft.character.length > 0 &&
          (draft.pose.length > 0 || draft.freeText.trim()) && (
            <small>
              Check for competing appearance details in the main prompt or pose
              photo. Describe only the needed features with a scoped prompt.
            </small>
          )}
        {draft.character.length > 0 && draft.pose.length > 0 && (
          <>
            <label>
              Pose input
              <select
                value={draft.poseMode ?? (locked ? "photo" : "guide")}
                onChange={(e) =>
                  change({
                    poseMode: e.target.value as RecipeDraft["poseMode"],
                  })
                }
              >
                <option value="guide">Pose guide · prioritize character</option>
                <option value="photo">Full pose photo</option>
              </select>
            </label>
            <small>
              {(draft.poseMode ?? (locked ? "photo" : "guide")) === "guide"
                ? "Use the character for identity and a simplified guide for body position."
                : "The pose photo can also influence appearance."}
            </small>
          </>
        )}
        {parent && (
          <div className="chip">
            <img alt="" src={imageUrl(parent)} />1 · Parent
          </div>
        )}
        {(["savedPromptIds", ...roles] as const).map((r) =>
          (draft[r] ?? []).map((id, i) => {
            const ids = [...(draft[r] ?? [])],
              asset = library.assets.find((a) => a.id === id),
              prompt = library.prompts.find((p) => p.id === id);
            return (
              <div key={r + i} className="chip">
                {asset && <img alt="" src={asset.imageUrl} />}
                <span title={prompt?.text}>
                  {r === "savedPromptIds"
                    ? roleName(prompt?.role ?? "general") + " text"
                    : ++ordinal + " · " + r}{" "}
                  / {asset?.name ?? prompt?.name}
                </span>
                {r !== "savedPromptIds" && i > 0 && (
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
                    if (r === "character" && ids.length === 0 && draft.cast) {
                      if (
                        draft.cast.signature?.trim() &&
                        !window.confirm(
                          "Remove the character photo and discard its distinctive features?",
                        )
                      )
                        return;
                      change({
                        character: ids,
                        cast: {
                          people: draft.cast.people,
                          interaction: draft.cast.interaction,
                        },
                      });
                    } else {
                      change({ [r]: ids });
                    }
                  }}
                >
                  ×
                </button>
              </div>
            );
          }),
        )}
        {!locked &&
          (
            [
              "pose",
              "character",
              "scene",
              "outfit",
              "object",
              "savedPromptIds",
            ] as const
          ).map((key) => {
            const entries = (
              key === "savedPromptIds"
                ? library.prompts
                : library.assets.filter((a) => a.role === key)
            ).filter(
              (a) =>
                !a.archived &&
                (("text" in a && a.role === "general") ||
                  !(draft[key] ?? []).includes(a.id)),
            );
            if (!entries.length) return null;
            const label = {
              pose: "Pose",
              character: "Character",
              scene: "Scene",
              outfit: "Outfit",
              object: "Object",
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
                      title={"text" in a ? a.text : a.name}
                      onClick={() => report(add(a))}
                    >
                      {"imageUrl" in a && (
                        <img loading="lazy" alt="" src={a.imageUrl} />
                      )}
                      <span>
                        {"text" in a ? roleName(a.role) + " · " : ""}
                        {a.name}
                      </span>
                      <b aria-hidden="true">+</b>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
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
              disabled={busy}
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
          <button
            disabled={busy}
            onClick={() => change({ directives: undefined })}
          >
            Use automatic directions
          </button>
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
      <button disabled={!!issue || busy} onClick={() => void act(true)}>
        Preview prompts
      </button>
      {prepared && (
        <div className="prompt-preview">
          <strong>Full prompts for this draft</strong>
          {draft.cast && (
            <small>
              {Math.min(...prepared.preview.remainingBytes)} bytes remaining in
              the longest prompt
            </small>
          )}
          {prepared.preview.effectivePrompts.map((text, i) => (
            <details key={i} open={i === 0}>
              <summary>Image {i + 1}</summary>
              <p>{text}</p>
            </details>
          ))}
        </div>
      )}
      <button
        className="primary"
        disabled={!!issue || busy}
        onClick={() => void act()}
      >
        {busy ? "Working…" : kind === "refine" ? "Generate 1" : "Generate 4"}
      </button>
    </aside>
  );
}
