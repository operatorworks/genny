import { TextCost } from "./Jobs.js";
import { CharacterProfiles } from "./CharacterProfiles.js";
import type { CharacterProfile, PromptRole } from "@genny/contracts";
import type { JobLists } from "./Jobs.js";
import { PromptRoleOptions } from "./PromptReference.js";
import { useState, useRef, useEffect, useCallback } from "react";
import {
  roleName,
  libraryRoles,
  type Role,
  type Asset,
  type SavedPrompt,
} from "@genny/contracts";
import { PromptReference } from "./PromptReference.js";
import { api } from "./api.js";

export type Library = {
  assets: Asset[];
  prompts: SavedPrompt[];
  presets: CharacterProfile[];
};
export function ReferenceLibrary({
  library,
  jobs,
  reload,
  add,
  refresh,
  close,
  dialog,
  output,
}: {
  library: Library;
  jobs: JobLists;
  reload: () => void;
  add: (entry: Asset | SavedPrompt) => string;
  refresh: () => Promise<void>;
  close: () => void;
  dialog: boolean;
  output?: string;
}) {
  const [editing, edit] = useState<SavedPrompt>();
  const [manual, setManual] = useState("");
  const [target, choose] = useState<PromptRole>("general");
  const [notice, notify] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  const [role, setRole] = useState<Role | "prompt">("character"),
    [query, search] = useState(""),
    [message, report] = useState(""),
    [busy, setBusy] = useState(false);
  const [available, ready] = useState<boolean>();
  const check = useCallback(() => {
    void api<{ available: boolean }>("vision")
      .then((v) => ready(v.available))
      .catch(() => ready(false));
  }, []);
  useEffect(() => {
    if (role === "prompt-reference") check();
  }, [check, role]);
  useEffect(() => {
    modal.current?.showModal();
  }, [dialog]);
  async function save(action?: () => Promise<unknown>) {
    report("");
    setBusy(true);
    try {
      await action?.();
      await refresh();
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const choices =
    role === "prompt"
      ? library.prompts
      : library.assets.filter((a) => a.role === role);
  const content = (
    <>
      <header>
        {output ? <h2>Save reference</h2> : <h1 tabIndex={-1}>Library</h1>}
        <button onClick={close}>Done</button>
      </header>
      {notice && <p role="status">{notice}</p>}
      <form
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
              edit(undefined);
              report("");
              setRole(e.target.value as typeof role);
              choose("general");
            }}
          >
            {libraryRoles.map((r) => (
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
        <CharacterProfiles library={library} save={save} busy={busy} />
      )}
      {!editing && message && <p role="alert">{message}</p>}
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
                      <form
                        aria-label="Edit saved prompt"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const data = new FormData(event.currentTarget);
                          const value =
                            event.currentTarget.querySelector(
                              "textarea",
                            )!.value;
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
                            search("");
                            edit(undefined);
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
                              report("");
                              edit(undefined);
                              if (message) void save();
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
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
                      <PromptReference
                        asset={a}
                        initial={target}
                        available={available}
                        check={check}
                        jobs={jobs}
                        reload={reload}
                      />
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
  return dialog ? (
    <dialog
      aria-label={output ? "Save reference" : "Browse library"}
      className="collection"
      ref={modal}
      onCancel={close}
    >
      {content}
    </dialog>
  ) : (
    <main className="collection">{content}</main>
  );
}
