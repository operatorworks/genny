import { useState, useRef, type ReactNode } from "react";
import {
  imageUrl,
  roleName,
  type Batch,
  type SavedPrompt,
} from "@genny/contracts";
import type { Selection } from "./HeroStage.js";
export function Timeline({
  children,
  controls = true,
}: {
  children: ReactNode;
  controls?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (direction: number) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: direction * el.clientWidth * 0.85 });
  };
  return (
    <div className="scroller">
      {controls && (
        <button
          className="pager"
          aria-label="Scroll left"
          onClick={() => move(-1)}
        >
          ‹
        </button>
      )}
      <div className="timeline" ref={ref}>
        {children}
      </div>
      {controls && (
        <button
          className="pager"
          aria-label="Scroll right"
          onClick={() => move(1)}
        >
          ›
        </button>
      )}
    </div>
  );
}
export function RecentRail({
  items,
  selection,
  pick,
  prompts,
  apply,
  manage,
  uploads,
  blocked,
}: {
  items: Batch[];
  selection?: Selection;
  pick: (s: Selection) => void;
  prompts?: SavedPrompt[];
  apply?: (p: SavedPrompt) => void;
  uploads?: () => void;
  manage?: () => void;
  blocked: boolean;
}) {
  const [query, search] = useState("");
  const [filter, setFilter] = useState("All");
  const match = (s: string) =>
    s.toLowerCase().includes(query.trim().toLowerCase());
  const groups = new Map<string, Batch[]>();
  if (filter !== "Descriptions")
    for (const batch of items) {
      const { text, instruction, prompts, draft } = batch.snapshot;
      if (
        !match(
          [
            text,
            instruction,
            draft.style?.name,
            draft.style?.text,
            ...prompts.map((p) => p.name),
          ].join(" "),
        )
      )
        continue;
      const day = new Date(batch.createdAt).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      const group = groups.get(day);
      if (group) group.push(batch);
      else groups.set(day, [batch]);
    }
  const saved = prompts?.filter(
    (p) => filter !== "Images" && !p.archived && match(p.name + " " + p.text),
  );
  return (
    <section className={prompts ? "library" : "recent"}>
      <header>
        <h2>{prompts ? "All work" : "Recent"}</h2>
        {uploads && <button onClick={uploads}>Uploaded images</button>}
        {manage && <button onClick={manage}>Manage references</button>}
      </header>
      <input
        type="search"
        aria-label="Search"
        placeholder="Search prompts"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {prompts && (
        <div className="row filters" role="group" aria-label="Library content">
          {["All", "Images", "Descriptions"].map((name) => (
            <button
              key={name}
              aria-pressed={filter === name}
              onClick={() => setFilter(name)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {!groups.size && !saved?.length && (
        <p>{query ? "No matches" : "No results yet"}</p>
      )}
      <Timeline controls={!prompts && items.length > 1}>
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
      </Timeline>
    </section>
  );
}
