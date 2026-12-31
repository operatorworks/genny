import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api.js";
import type { Library } from "./ReferenceLibrary.js";
export function CharacterProfiles({
  uncertain,
  warn,
  seed,
  dirty,
  refresh,
  library,
  save,
  busy,
}: {
  uncertain: boolean;
  warn: (value: boolean) => void;
  seed?: { id: string; name: string };
  dirty: (value: boolean) => void;
  refresh: () => Promise<void>;
  library: Library;
  save: (action: () => Promise<unknown>) => Promise<void>;
  busy: boolean;
}) {
  const { assets, prompts, presets } = library;
  const panel = useRef<HTMLDetailsElement>(null);

  const [profileName, setName] = useState(seed?.name ?? "");
  const [character, choose] = useState(seed?.id ?? "");
  useEffect(() => {
    if (seed) {
      panel.current!.open = true;
      panel.current!.querySelector("input")?.focus();
      dirty(true);
    }
  }, [seed, dirty]);
  const missing =
    character &&
    !assets.some(
      (a) => a.role === "character" && a.id === character && !a.archived,
    );
  function images(role: string) {
    return assets
      .filter((a) => !a.archived && a.role === role)
      .map((a) => (
        <option key={a.id} value={a.id}>
          Image · {a.name}
        </option>
      ));
  }
  function texts(role: string) {
    return prompts
      .filter((p) => !p.archived && p.role === role)
      .map((p) => (
        <option key={p.id} value={p.id}>
          Text · {p.name}
        </option>
      ));
  }
  return (
    <details ref={panel}>
      <summary>Character profiles</summary>
      <form
        onChange={() => dirty(true)}
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget,
            data = new FormData(form),
            id = data.get("outfit");
          const outfit = !id
            ? undefined
            : assets.some((a) => a.id === id)
              ? { kind: "image", assetId: id }
              : { kind: "text", promptId: id };
          if (
            uncertain &&
            !confirm(
              "Check existing profiles first. Save a possible duplicate?",
            )
          )
            return;
          void save(async () => {
            await api("character-profiles", {
              name: data.get("name"),
              characterId: data.get("character"),
              hairPromptId: data.get("hair") || undefined,
              bodyPromptId: data.get("body") || undefined,
              outfit,
            }).catch((e) => {
              if (!(e instanceof ApiError && e.status < 500)) {
                warn(true);
                void refresh().catch(() => {});
              }
              throw e;
            });
            warn(false);
            form.reset();
            setName("");
            choose("");
            dirty(false);
          });
        }}
      >
        {uncertain && (
          <p role="alert">
            Profile save unconfirmed. Check the list before trying again.{" "}
            <button
              type="button"
              onClick={() => void refresh().catch(() => {})}
            >
              Refresh profiles
            </button>
          </p>
        )}
        <label>
          Profile name
          <input
            required
            maxLength={120}
            name="name"
            value={profileName}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Character
          <select
            name="character"
            required
            value={missing ? "" : character}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">Select…</option>
            {images("character")}
          </select>
        </label>
        <label>
          Hair
          <select name="hair">
            <option value="">Keep current</option>
            {texts("hair")}
          </select>
        </label>
        <label>
          Body
          <select name="body">
            <option value="">Keep current</option>
            {texts("body")}
          </select>
        </label>
        <label>
          Outfit
          <select name="outfit">
            <option value="">Keep current</option>
            {images("outfit")}
            {texts("outfit")}
          </select>
        </label>
        {missing && (
          <p role="alert">
            Character unavailable.{" "}
            <button
              type="button"
              onClick={() => void refresh().catch(() => {})}
            >
              Refresh library
            </button>
          </p>
        )}
        <button disabled={busy || !!missing}>Save profile</button>
      </form>
      {presets
        .filter((p) => !p.archived)
        .map((p) => {
          function patch(body: object) {
            void save(() =>
              api("character-profiles/" + p.id, body, undefined, "PATCH"),
            );
          }
          return (
            <div className="row" key={p.id}>
              {p.name}
              <button
                disabled={busy}
                onClick={() => {
                  const name = prompt("New name", p.name);
                  if (name) patch({ name });
                }}
              >
                Rename
              </button>
              <button disabled={busy} onClick={() => patch({ archived: true })}>
                Archive
              </button>
            </div>
          );
        })}
    </details>
  );
}
