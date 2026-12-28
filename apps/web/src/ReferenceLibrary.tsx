import { useState, useRef, useEffect } from "react";
import {
  roles,
  type Role,
  type Asset,
  type SavedPrompt,
} from "@genny/contracts";
import { api } from "./api.js";

export type Library = { assets: Asset[]; prompts: SavedPrompt[] };
export function ReferenceLibrary({
  library,
  add,
  refresh,
  close,
  output,
}: {
  library: Library;
  add: (entry: Asset | SavedPrompt) => void;
  refresh: () => Promise<void>;
  close: () => void;
  output?: string;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [role, setRole] = useState<Role | "prompt">("character"),
    [query, search] = useState(""),
    [message, report] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    modal.current?.showModal();
  }, []);
  async function save(action: () => Promise<unknown>) {
    report("");
    setBusy(true);
    try {
      await action();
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
  return (
    <dialog ref={modal} onCancel={close}>
      <header>
        <h2>{output ? "Save reference" : "Library"}</h2>
        <button onClick={close}>Done</button>
      </header>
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
            search("");
            if (output) close();
          });
        }}
      >
        <label>
          Role
          <select
            name="role"
            value={role}
            onChange={(e) => setRole(e.target.value as typeof role)}
          >
            {roles.map((r) => (
              <option key={r}>{r}</option>
            ))}
            {!output && <option>prompt</option>}
          </select>
        </label>
        <input required maxLength={120} placeholder="Name" name="name" />
        {role === "prompt" ? (
          <textarea required placeholder="Saved prompt" name="text" />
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
          Save {role}
        </button>
      </form>
      {message && <p role="alert">{message}</p>}
      {!output && (
        <>
          <input
            type="search"
            placeholder="Search by name"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {choices
            .filter(
              (a) =>
                !a.archived &&
                a.name.toLowerCase().includes(query.toLowerCase()),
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
              return (
                <article key={a.id}>
                  {"imageUrl" in a ? (
                    <img src={a.imageUrl} alt={a.name} />
                  ) : (
                    <p>{a.text}</p>
                  )}
                  <div className="row">
                    <button onClick={() => add(a)}>+ {a.name}</button>
                    <button
                      onClick={() => {
                        const name = prompt("New name", a.name);
                        if (name) void patch({ name });
                      }}
                    >
                      Rename
                    </button>
                    <button onClick={() => void patch({ archived: true })}>
                      Archive
                    </button>
                  </div>
                </article>
              );
            })}
        </>
      )}
    </dialog>
  );
}
