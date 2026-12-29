import { interactionLabels } from "./CastEditor.js";
import { selectEntry, editSnapshot } from "./draft.js";
import { Jobs, useReviews } from "./Jobs.js";
import type { Asset, SavedPrompt } from "@genny/contracts";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { castSubject, roleName, base, type Batch } from "@genny/contracts";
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
      outfit: [],
      object: [],
    },
  };
}
const pages = ["Studio", "Library", "History", "Jobs"] as const;
function currentPage() {
  return (
    pages.find(
      (name) => location.hash.split("?")[0] === "#/" + name.toLowerCase(),
    ) ?? "Studio"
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
    jobs,
    jobsDown,
    reloadJobs,
    offline,
    metadataDown,
    libraryDown,
  } = useStudioData(page === "Jobs");
  const reviews = useReviews(() => {
    reloadJobs();
    void refresh().catch(() => {});
  });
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
  const batchDraft = current && editSnapshot(current.snapshot);
  const batchCast = batchDraft?.draft.cast;
  const batchText = batchDraft?.overflow ?? batchDraft?.draft.freeText;
  function editBatch(clear: boolean) {
    if (!current || !batchDraft) return;
    const { parentOutputId: parent, snapshot } = current;
    const instruction = snapshot.instruction ?? "";
    update({
      kind: !parent ? "grid" : instruction ? "refine" : "vary",
      parent,
      instruction,
      draft: clear ? { ...batchDraft.draft, freeText: "" } : batchDraft.draft,
      overflow: clear ? undefined : batchDraft.overflow,
    });
    requestAnimationFrame(() =>
      document.getElementById("main-prompt")?.focus(),
    );
  }
  function branch(kind: "reroll" | "vary" | "refine", parent?: string) {
    if (!current) return;
    update({
      kind,
      parent: kind === "reroll" ? current.parentOutputId : parent,
      source: current.id,
      ...(kind === "reroll"
        ? { draft: { ...current.snapshot.draft, directives: undefined } }
        : editSnapshot(current.snapshot)),
      instruction:
        kind === "reroll" ? (current.snapshot.instruction ?? "") : "",
    });
    document.querySelector("aside button")?.scrollIntoView({ block: "center" });
    document
      .querySelector<HTMLButtonElement>("aside button")
      ?.focus({ preventScroll: true });
  }
  function add(entry: Asset | SavedPrompt) {
    if (edit.kind === "reroll") return "Start a new draft to add references.";
    const { draft, conflicts, error } = selectEntry(edit.draft, entry, library);
    if (error) return error;
    if (
      conflicts.length &&
      !confirm("Replace " + conflicts.join(", ") + " with " + entry.name + "?")
    )
      return "Kept existing references.";
    update({
      ...edit,
      draft,
      overflow: entry.role === "general" ? undefined : edit.overflow,
    });
    return "Added " + entry.name + " to the studio draft.";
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
              {name === "Jobs" && jobs.active.length > 0
                ? " (" + jobs.active.length + ")"
                : ""}
            </a>
          ))}
        </div>
      </nav>
      {offline && <p role="alert">Connection interrupted. Reconnecting…</p>}
      {metadataDown && (
        <p role="alert">Model readiness could not refresh. Retrying…</p>
      )}
      {libraryDown && <p role="alert">Library unavailable. Retrying…</p>}
      {jobsDown && <p role="alert">Jobs unavailable. Retrying…</p>}
      {page === "Jobs" && (
        <Jobs
          jobs={jobs}
          assets={library.assets}
          batches={items}
          navigate={navigate}
          reload={reloadJobs}
          reviews={reviews}
        />
      )}
      {page === "Studio" && (
        <main>
          <Composer
            edit={edit}
            add={add}
            update={update}
            library={
              frozen
                ? {
                    assets: frozen.inputs.map((i) => i.asset),
                    prompts: frozen.prompts,
                    presets: [],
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
            {batchDraft && (
              <div className="batch-prompt">
                <strong>Prompt used for this batch</strong>
                <p>{batchText?.trim() ? batchText : "No main prompt"}</p>
                {batchCast && (
                  <>
                    <strong>
                      People from left to right
                      {batchCast.interaction &&
                        " · " + interactionLabels[batchCast.interaction]}
                    </strong>
                    <p>
                      {batchCast.people
                        .map((person, i) => {
                          const photo =
                            batchDraft.draft.character.length &&
                            castSubject(batchCast) === i;
                          const label = photo ? " · Photo" : "";
                          const features =
                            photo && batchCast.signature
                              ? " · " + batchCast.signature
                              : "";
                          return `${i + 1}${label} — ${person}${features}`;
                        })
                        .join("\n")}
                    </p>
                  </>
                )}
                <button onClick={() => editBatch(false)}>Edit as draft</button>{" "}
                {!!batchText?.trim() && (
                  <button onClick={() => editBatch(true)}>
                    Use without main prompt
                  </button>
                )}
                <small>
                  Reuses the references. Reroll always repeats the original
                  prompt.
                </small>
              </div>
            )}
            {current ? (
              <details>
                <summary>{current.status} · Inspect inputs</summary>
                <p>{current.snapshot.text}</p>
                {current.snapshot.prompts.map((p) => (
                  <p key={p.id}>
                    <strong>
                      {roleName(p.role)} · {p.name}
                    </strong>{" "}
                    {p.text}
                  </p>
                ))}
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
          jobs={jobs}
          reload={reloadJobs}
          close={() => {
            if (page === "Library") location.hash = "/studio";
            else open(undefined);
          }}
          add={add}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Studio />);
