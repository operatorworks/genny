import { useState } from "react";
import {
  imageUrl,
  roleName,
  type Batch,
  type SavedPrompt,
} from "@genny/contracts";
import type { Selection } from "./HeroStage.js";
export function RecentRail({
  items,
  selection,
  pick,
  prompts,
  apply,
  manage,
  blocked,
}: {
  items: Batch[];
  selection?: Selection;
  pick: (s: Selection) => void;
  prompts?: SavedPrompt[];
  apply?: (p: SavedPrompt) => void;
  manage?: () => void;
  blocked: boolean;
}) {
  const [query, search] = useState("");
  const match = (s: string) =>
    s.toLowerCase().includes(query.trim().toLowerCase());
  const groups = Map.groupBy(
    items.filter((b) =>
      match(
        [
          b.snapshot.text,
          b.snapshot.instruction,
          ...b.snapshot.prompts.map((p) => p.name),
        ].join(" "),
      ),
    ),
    (b) =>
      new Date(b.createdAt).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
  );
  const saved = prompts?.filter(
    (p) => !p.archived && match(p.name + " " + p.text),
  );
  return (
    <section className={prompts ? "library" : "recent"}>
      <header>
        <h2>{prompts ? "All work" : "Recent"}</h2>
        {manage && <button onClick={manage}>Manage references</button>}
      </header>
      <input
        type="search"
        aria-label="Search"
        placeholder="Search prompts"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {!groups.size && !saved?.length && (
        <p>{query ? "No matches" : "No results yet"}</p>
      )}
      <div className="timeline">
        {!!saved?.length && (
          <section>
            <h3>Saved descriptions</h3>
            <div className="gallery">
              {saved.map((p) => (
                <button
                  key={p.id}
                  disabled={blocked}
                  onClick={() => apply?.(p)}
                >
                  <small>{roleName(p.role)}</small>
                  <strong>{p.name}</strong>
                  <span>{p.text}</span>Use in Create
                </button>
              ))}
            </div>
          </section>
        )}
        {Array.from(groups, ([day, rows]) => (
          <section key={day}>
            <h3>{day}</h3>
            <div className="gallery">
              {rows.flatMap((b) =>
                (prompts
                  ? b.slots
                  : [b.slots.find((s) => s.outputId) ?? b.slots[0]]
                ).map((s) => (
                  <button
                    key={b.id + s.index}
                    className="history"
                    aria-pressed={
                      b.id === selection?.batchId &&
                      (!prompts || s.index === selection.index)
                    }
                    aria-label={
                      "Batch " + b.id.slice(0, 8) + " · result " + (s.index + 1)
                    }
                    onClick={() => pick({ batchId: b.id, index: s.index })}
                  >
                    {s.outputId && (
                      <img loading="lazy" alt="" src={imageUrl(s.outputId)} />
                    )}
                    <small>
                      {s.outputId ? b.status : s.attempts.at(-1)?.state} ·{" "}
                      {prompts ? s.index + 1 : b.slots.length}
                    </small>
                  </button>
                )),
              )}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
