import { api } from "./api.js";
import type { Library } from "./ReferenceLibrary.js";
export function CharacterProfiles({
  library,
  save,
  busy,
}: {
  library: Library;
  save: (action: () => Promise<unknown>) => Promise<void>;
  busy: boolean;
}) {
  const { assets, prompts, presets } = library;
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
    <details>
      <summary>Character profiles</summary>
      <form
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
          void save(async () => {
            await api("character-profiles", {
              name: data.get("name"),
              characterId: data.get("character"),
              hairPromptId: data.get("hair") || undefined,
              bodyPromptId: data.get("body") || undefined,
              outfit,
            });
            form.reset();
          });
        }}
      >
        <label>
          Profile name
          <input required maxLength={120} name="name" />
        </label>
        <label>
          Character
          <select name="character" required>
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
        <button disabled={busy}>Save profile</button>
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
