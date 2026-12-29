import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { base, type Batch } from "@genny/contracts";
import { Composer, type Editing } from "./Composer.js";
import { History } from "./History.js";
import { BatchGrid } from "./BatchGrid.js";
import { ReferenceLibrary } from "./ReferenceLibrary.js";
import { useStudioData } from "./useStudioData.js";
import { merge } from "./api.js";
import "./studio.css";

function empty(): Editing {
  return {
    kind: "grid",
    instruction: "",
    draft: {
      model: base,
      freeText: "",
      savedPromptIds: [],
      character: [],
      pose: [],
      scene: [],
    },
  };
}
const pages = ["Studio", "Library", "History"] as const;
function currentPage() {
  return (
    pages.find((name) => location.hash === "#/" + name.toLowerCase()) ??
    "Studio"
  );
}

function Studio() {
  const [page, setPage] = useState(currentPage);
  useEffect(() => {
    function changed() {
      open(undefined);
      setPage(currentPage());
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("main h1")?.focus(),
      );
    }
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  useEffect(() => {
    document.title = page + " · Genny";
  }, [page]);

  const {
    items,
    setItems,
    library,
    profiles,
    refresh,
    offline,
    metadataDown,
    libraryDown,
  } = useStudioData();
  const [selected, select] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  function navigate(id: string) {
    select(id);
    location.hash = "/studio";
    requestAnimationFrame(() => heading.current?.focus());
  }
  const [modal, open] = useState<{ output?: string }>();
  const [edit, update] = useState(empty);

  const current = items.find((b) => b.id === selected) ?? items[0];
  function done(b: Batch) {
    setItems((old) => merge(old, [b]));
    select(b.id);
  }
  function branch(kind: "reroll" | "vary" | "refine", parent?: string) {
    if (!current) return;
    update({
      kind,
      parent: kind === "reroll" ? current.parentOutputId : parent,
      source: current.id,
      draft: { ...current.snapshot.draft, directives: undefined },
      instruction:
        kind === "reroll" ? (current.snapshot.instruction ?? "") : "",
    });
    document.querySelector("aside button")?.scrollIntoView({ block: "center" });
    document
      .querySelector<HTMLButtonElement>("aside button")
      ?.focus({ preventScroll: true });
  }
  const frozen =
    edit.kind === "reroll"
      ? items.find((b) => b.id === edit.source)?.snapshot
      : undefined;
  return (
    <>
      <nav>
        <div>
          <b>✳</b> Genny <span>Image studio</span>
        </div>
        <div className="tabs">
          {pages.map((name) => (
            <a
              key={name}
              href={"#/" + name.toLowerCase()}
              aria-current={page === name ? "page" : undefined}
            >
              {name}
            </a>
          ))}
        </div>
      </nav>
      {offline && <p role="alert">Connection interrupted. Reconnecting…</p>}
      {metadataDown && (
        <p role="alert">Model readiness could not refresh. Retrying…</p>
      )}
      {libraryDown && <p role="alert">Library unavailable. Retrying…</p>}
      {page === "Studio" && (
        <main>
          <Composer
            edit={edit}
            update={update}
            library={
              frozen
                ? {
                    assets: frozen.inputs.map((i) => i.asset),
                    prompts: frozen.prompts,
                  }
                : library
            }
            profiles={profiles}
            open={() => open({})}
            done={done}
            reset={() => update(empty())}
          />
          <section className="workspace">
            <header>
              <h1 ref={heading} tabIndex={-1}>
                {current ? current.kind : "Your canvas"}
              </h1>
              {current ? (
                <button onClick={() => branch("reroll")}>↻ Reroll 4</button>
              ) : (
                <small>2 × 2</small>
              )}
            </header>
            {current ? (
              <details>
                <summary>{current.status} · Inspect inputs</summary>
                <p>{current.snapshot.text}</p>
                {current.snapshot.inputs.map(({ asset }, i) => (
                  <div className="chip" key={i}>
                    <a
                      href={`/api/v1/batches/${current.id}/inputs/${i}/image`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={"View prepared " + asset.role}
                    >
                      <img
                        loading="lazy"
                        alt=""
                        src={`/api/v1/batches/${current.id}/inputs/${i}/image`}
                      />
                    </a>
                    {i + 1} ·{" "}
                    {asset.role === "pose" &&
                    current.snapshot.draft.poseMode === "guide"
                      ? "pose guide"
                      : asset.role}{" "}
                    / {asset.name}
                  </div>
                ))}
                {current.slots.map((s) => (
                  <p key={s.index}>{s.attempts[0].effectivePrompt}</p>
                ))}
              </details>
            ) : (
              <p>Four previews will appear here as they finish.</p>
            )}
            {current?.sourceBatchId && (
              <button onClick={() => navigate(current.sourceBatchId!)}>
                ← Source batch
              </button>
            )}
            <BatchGrid
              batch={current}
              branch={(id, k) => branch(k, id)}
              save={(output) => open({ output })}
              done={done}
            />
          </section>
        </main>
      )}
      {page === "History" && (
        <main className="collection">
          <History items={items} select={navigate} current={current} />
        </main>
      )}
      {(page === "Library" || (page === "Studio" && modal)) && (
        <ReferenceLibrary
          library={library}
          dialog={page === "Studio"}
          output={modal?.output}
          refresh={refresh}
          close={() => {
            if (page === "Library") location.hash = "/studio";
            else open(undefined);
          }}
          add={(entry) => {
            const key = "role" in entry ? entry.role : "savedPromptIds";
            if (
              key === "output" ||
              key === "prompt-reference" ||
              edit.kind === "reroll"
            )
              return "Start a new draft to add references.";
            if (edit.draft[key].includes(entry.id))
              return entry.name + " is already in the draft.";
            update({
              ...edit,
              draft: { ...edit.draft, [key]: [...edit.draft[key], entry.id] },
            });
            return "Added " + entry.name + " to the studio draft.";
          }}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Studio />);
