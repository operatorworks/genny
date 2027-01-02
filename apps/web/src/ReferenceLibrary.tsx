import { UploadedImages, type ImageActions } from "./UploadedImages.js";
import type { ImageAsset } from "@genny/contracts";
import { Dialog } from "./Dialog.js";
import { TextCost } from "./Jobs.js";
import { CharacterProfiles } from "./CharacterProfiles.js";
import type { CharacterProfile, PromptRole } from "@genny/contracts";

import { PromptRoleOptions } from "./PromptRoleOptions.js";
import { useImperativeHandle, useRef, useState } from "react";
import {
  roleName,
  libraryRoles,
  type Role,
  type Asset,
  type SavedPrompt,
} from "@genny/contracts";

import { api } from "./api.js";

export type Library = {
  assets: Asset[];
  prompts: SavedPrompt[];
  presets: CharacterProfile[];
};
export function ReferenceLibrary({
  profileWarning,
  canLeave,
  actions,
  images,
  inline,
  library,
  describe,
  add,
  refresh,
  close,

  output,
}: {
  profileWarning: { uncertain: boolean; warn: (value: boolean) => void };
  canLeave: React.RefObject<(() => boolean) | null>;
  actions: ImageActions;
  images?: boolean;
  inline?: boolean;
  library: Library;
  describe: (id: string, role: PromptRole) => void;
  add: (entry: Asset | SavedPrompt) => string;
  refresh: () => Promise<void>;
  close: () => void;

  output?: string;
}) {
  const [gallery, show] = useState(!!images),
    [photo, editPhoto] = useState<ImageAsset>(),
    [profile, seed] = useState<{ id: string; name: string; request: number }>(),
    [dirty, mark] = useState(false);
  const referenceForm = useRef<HTMLFormElement>(null);
  const [uploadDirty, markUpload] = useState(false);
  function referenceDirty() {
    if (!referenceForm.current) return false;
    const data = new FormData(referenceForm.current);
    const file = data.get("file");
    return !!(
      data.get("name") ||
      manual ||
      (file instanceof File && file.name)
    );
  }
  function canDiscard() {
    return (
      !(photo || editing || dirty || uploadDirty || referenceDirty()) ||
      confirm("Discard unsaved changes?")
    );
  }
  useImperativeHandle(canLeave, () => () => {
    if (busy) {
      report("Please wait for the save to finish.");
      return false;
    }
    return canDiscard();
  });
  function prepare(role: Parameters<ImageActions["prepare"]>[0]) {
    if (
      dirty &&
      !confirm(
        role === "character"
          ? "Replace the unsaved profile?"
          : "Discard the unsaved profile?",
      )
    )
      return false;
    if (
      role !== "character" &&
      uploadDirty &&
      !confirm("Discard the unsaved upload?")
    )
      return false;
    if (referenceDirty() && !confirm("Discard the unsaved reference?"))
      return false;
    return actions.prepare(role);
  }
  const [editing, edit] = useState<SavedPrompt>();
  const [manual, setManual] = useState("");
  const [target, choose] = useState<PromptRole>("general");
  const [notice, notify] = useState("");

  const [role, setRole] = useState<Role | "prompt">("character"),
    [query, search] = useState("");
  const { save, busy, message, report, run } = useLibrarySave(refresh);
  const choices =
    role === "prompt"
      ? library.prompts.filter((p) => p.role !== "style")
      : library.assets.filter((a) => a.role === role);
  const content = (
    <>
      {notice && <p role="status">{notice}</p>}
      <form
        ref={referenceForm}
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget,
            data = new FormData(form);
          void save(async () => {
            if (role === "prompt")
              await api("prompts", {
                name: data.get("name"),
                text: data.get("text"),
                role: target,
              });
            else {
              if (output)
                data.set(
                  "file",
                  await (await fetch(output)).blob(),
                  "result.png",
                );
              await api("assets", data);
            }
            form.reset();
            setManual("");
            search("");
            if (output) close();
          });
        }}
      >
        <label>
          Role
          <select
            aria-label="Role"
            name="role"
            value={role}
            onChange={(e) => {
              if (editing && !confirm("Discard prompt changes?")) return;
              edit(undefined);
              report("");
              setRole(e.target.value as typeof role);
              choose("general");
            }}
          >
            {libraryRoles
              .filter((r) => r !== "image")
              .map((r) => (
                <option key={r} value={r}>
                  {r === "prompt-reference" ? "Prompt reference" : r}
                </option>
              ))}
            {!output && <option>prompt</option>}
          </select>
        </label>
        <input required maxLength={120} placeholder="Name" name="name" />
        {role === "prompt" ? (
          <>
            <label>
              Prompt type
              <select
                value={target}
                onChange={(e) => choose(e.target.value as PromptRole)}
              >
                <PromptRoleOptions />
              </select>
            </label>
            <textarea
              required
              placeholder="Saved prompt"
              name="text"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
            />
            {target !== "general" && <TextCost text={manual} />}
          </>
        ) : output ? (
          <img src={output} alt="Selected result" />
        ) : (
          <input
            type="file"
            name="file"
            required
            accept="image/jpeg,image/png,image/webp"
          />
        )}
        <button className="primary" disabled={busy}>
          Save {role === "prompt-reference" ? "prompt reference" : role}
        </button>
      </form>
      {(role === "object" || role === "outfit") && (
        <p>
          Crop to the item alone before uploading. A person in the photo can
          transfer unwanted features.{" "}
          <button
            onClick={() => {
              choose(role);
              setRole("prompt-reference");
            }}
          >
            Use a description
          </button>
        </p>
      )}

      {!output && (
        <>
          <input
            type="search"
            placeholder="Search by name"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {role === "prompt-reference" && (
            <p>
              Use Qwen3-VL on Spark to describe a photo. Review the text before
              saving it to your prompts.
            </p>
          )}
          <div className="results">
            {choices
              .filter(
                (a) =>
                  editing?.id === a.id ||
                  (!a.archived &&
                    a.name.toLowerCase().includes(query.toLowerCase())),
              )
              .map((a) => {
                const patch = (data: object) =>
                  save(() =>
                    api(
                      (role === "prompt" ? "prompts/" : "assets/") + a.id,
                      data,
                      undefined,
                      "PATCH",
                    ),
                  );
                if (editing?.id === a.id)
                  return (
                    <article key={a.id}>
                      <PromptEditor
                        editing={editing}
                        refresh={refresh}
                        close={() => edit(undefined)}
                        saved={() => search("")}
                      />
                    </article>
                  );
                return (
                  <article key={a.id}>
                    {"imageUrl" in a ? (
                      <img loading="lazy" src={a.imageUrl} alt={a.name} />
                    ) : (
                      <>
                        <strong>{roleName(a.role)} · Text</strong>
                        <p>{a.text}</p>
                      </>
                    )}
                    {"role" in a && a.role === "prompt-reference" && (
                      <>
                        <strong>{a.name}</strong>
                        <button
                          disabled={busy}
                          onClick={() => {
                            if (prepare("prompt-reference"))
                              describe(a.id, target);
                          }}
                        >
                          Open in Describe
                        </button>
                      </>
                    )}
                    <div className="row">
                      {a.role !== "prompt-reference" && (
                        <button disabled={busy} onClick={() => notify(add(a))}>
                          + {a.name}
                        </button>
                      )}
                      {"text" in a ? (
                        <button
                          disabled={busy || !!editing}
                          onClick={() => {
                            report("");
                            edit(a);
                          }}
                        >
                          Edit prompt
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            const name = prompt("New name", a.name);
                            if (name) void patch({ name });
                          }}
                        >
                          Rename
                        </button>
                      )}
                      <button onClick={() => void patch({ archived: true })}>
                        Archive
                      </button>
                    </div>
                  </article>
                );
              })}
          </div>
        </>
      )}
    </>
  );
  const contents = (
    <>
      {!output && !inline && (
        <div className="row">
          <button
            disabled={busy || !!photo}
            aria-pressed={!gallery}
            onClick={() => {
              if (!uploadDirty || confirm("Discard the unsaved upload?")) {
                markUpload(false);
                show(false);
              }
            }}
          >
            References
          </button>
          <button
            disabled={busy || !!editing}
            aria-pressed={gallery}
            onClick={() => {
              if (
                referenceDirty() &&
                !confirm("Discard the unsaved reference?")
              )
                return;
              setManual("");
              show(true);
            }}
          >
            Uploaded images
          </button>
        </div>
      )}
      {message && <p role="alert">{message}</p>}
      {!output && (!inline || !gallery || profile) && (
        <fieldset disabled={busy || !!photo}>
          <CharacterProfiles
            {...profileWarning}
            key={profile?.request}
            seed={profile}
            dirty={mark}
            refresh={refresh}
            library={library}
            save={save}
            busy={busy}
          />
        </fieldset>
      )}
      {!gallery && content}
      {gallery && (
        <div>
          <fieldset disabled={busy}>
            <UploadedImages
              dirty={markUpload}
              assets={library.assets}
              editing={photo}
              edit={editPhoto}
              refresh={refresh}
              run={run}
              actions={{
                ...actions,
                prepare,
                pose: (asset) => {
                  canLeave.current = null;
                  actions.pose(asset);
                },
              }}
              launch={(asset, name) => {
                if (asset.role === "character")
                  seed({
                    id: asset.id,
                    name,
                    request: (profile?.request ?? 0) + 1,
                  });
                else {
                  canLeave.current = null;
                  describe(asset.id, "general");
                }
              }}
            />
          </fieldset>
        </div>
      )}
    </>
  );
  return inline ? (
    <section className="collection">{contents}</section>
  ) : (
    <Dialog
      title={output ? "Save reference" : "Browse library"}
      close={() => {
        if (!busy && canDiscard()) close();
      }}
      className="collection"
    >
      {contents}
    </Dialog>
  );
}

export function useLibrarySave(refresh: () => Promise<void>) {
  const [message, report] = useState(""),
    [busy, setBusy] = useState(false);
  async function run(action: () => Promise<unknown>) {
    report("");
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e) {
      report((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function save(action?: () => Promise<unknown>) {
    await run(async () => {
      await action?.();
      await refresh();
    });
  }
  return { save, busy, message, report, run };
}
export function PromptEditor({
  editing,
  refresh,
  saved,
  close,
}: {
  editing: SavedPrompt;
  refresh: () => Promise<void>;
  saved?: () => void;
  close: () => void;
}) {
  const { save, busy, message } = useLibrarySave(refresh);
  return (
    <form
      aria-label="Edit saved prompt"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const value = event.currentTarget.querySelector("textarea")!.value;
        void save(async () => {
          await api<SavedPrompt>(
            "prompts/" + editing.id,
            {
              name: data.get("name"),
              text:
                value === editing.text.replace(/\r\n?/g, "\n")
                  ? editing.text
                  : value,
              expectedName: editing.name,
              expectedText: editing.text,
            },
            undefined,
            "PATCH",
          );
          saved?.();
          close();
        });
      }}
    >
      <label>
        Prompt name
        <input
          required
          maxLength={120}
          name="name"
          defaultValue={editing.name}
          disabled={busy}
        />
      </label>
      <label>
        Prompt text
        <textarea
          required
          name="text"
          maxLength={editing.role === "style" ? 2048 : undefined}
          defaultValue={editing.text}
          disabled={busy}
        />
      </label>
      {message && <p role="alert">{message}</p>}
      <div className="row">
        <button className="primary" disabled={busy}>
          Save changes
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            close();
            if (message) void save();
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
