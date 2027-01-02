import { useGeneration, type Editing } from "./useGeneration.js";
import { HeroStage, type Selection } from "./HeroStage.js";
import { ResultInspector } from "./ResultInspector.js";
import { RecentRail } from "./RecentRail.js";
import { StyleDialog, useStyleSave, type StyleView } from "./StyleDialog.js";
import { type StyleSelection } from "@genny/contracts";
import { withStyle, selectEntry, editSnapshot } from "./draft.js";
import { Jobs, useReviews } from "./Jobs.js";
import type { Asset, SavedPrompt } from "@genny/contracts";
import { useMemo, useLayoutEffect, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { base, type Batch } from "@genny/contracts";
import { SavedPoses, type PoseIntent } from "./SavedPoses.js";
import { Composer } from "./Composer.js";
import { Dialog } from "./Dialog.js";
import { DescribePanel, useDescription } from "./DescribePanel.js";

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

      scene: [],
      outfit: [],
      object: [],
    },
  };
}
const pages = ["Create", "Describe", "Library"] as const;
type StudioMode = (typeof pages)[number];
const tabs = {
  uploads: "Uploaded images",
  poses: "Poses",
  results: "Results",
  descriptions: "Descriptions",
  references: "References",
};
type Tab = keyof typeof tabs;
function currentRoute(hash = location.hash) {
  const page = currentPage(hash);
  const tab = new URLSearchParams(hash.split("?")[1]).get("tab");
  return page === "Library"
    ? {
        page,
        tab:
          tab && Object.hasOwn(tabs, tab) ? (tab as Tab) : ("uploads" as const),
      }
    : { page };
}
function currentPage(hash: string): StudioMode {
  return (
    pages.find((name) => hash.split("?")[0] === "#/" + name.toLowerCase()) ??
    "Create"
  );
}

function Studio() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    function resize() {
      if (!viewport || viewport.scale !== 1) return;
      const inset = Math.max(
        0,
        innerHeight - viewport.height - viewport.offsetTop,
      );
      document.documentElement.style.setProperty("--keyboard", inset + "px");
      const field = document.activeElement;
      if (
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement
      ) {
        field.scrollIntoView({ block: "center" });
      }
    }
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, []);

  const [modal, open] = useState<
    | { kind: "references"; output?: string }
    | { kind: "result"; selection: Selection }
    | { kind: "activity" }
    | { kind: "styles"; view: StyleView }
  >();
  const [uncertainProfile, warnProfile] = useState(false);
  const [uncertainUpload, warnUpload] = useState(false);
  const [poseEditor, setPoseEditor] = useState<PoseIntent>();
  function launch(intent: PoseIntent) {
    if (generation.blocked) return;
    setPoseEditor(intent);
    go("Create");
  }
  const canLeavePose = useRef<(() => boolean) | null>(null);
  const canLeaveLibrary = useRef<(() => boolean) | null>(null);
  const [{ page, tab }, setRoute] = useState(currentRoute);
  function canNavigate() {
    return (
      canLeaveLibrary.current?.() !== false &&
      canLeavePose.current?.() !== false
    );
  }
  const position = useRef<number>(history.state?.genny ?? 0);
  const acceptedHash = useRef(location.hash);
  function push(hash: string) {
    acceptedHash.current = hash;
    history.pushState({ genny: ++position.current }, "", hash);
    setRoute(currentRoute());
  }
  function changeTab(e: React.MouseEvent<HTMLAnchorElement>) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)
      return;
    e.preventDefault();
    const target = currentRoute(e.currentTarget.hash);
    if (target.page === page && target.tab === tab) return;
    if (!canNavigate()) return;
    push(e.currentTarget.hash);
  }
  useEffect(() => {
    history.replaceState({ genny: position.current }, "");
    let restoring = false;
    // Traversal between duplicate URLs emits popstate without hashchange.
    function syncPosition(event: PopStateEvent) {
      if (
        location.hash === acceptedHash.current &&
        event.state?.genny !== undefined
      )
        position.current = event.state.genny;
    }
    function changed() {
      if (restoring) {
        restoring = false;
        return;
      }
      const target = history.state?.genny;
      if (!canNavigate()) {
        restoring = true;
        history.go(target === undefined ? -1 : position.current - target);
        return;
      }
      acceptedHash.current = location.hash;
      position.current = target ?? position.current + 1;
      if (target === undefined)
        history.replaceState({ genny: position.current }, "");
      open(undefined);
      setPoseEditor(undefined);
      setRoute(currentRoute());
    }
    window.addEventListener("hashchange", changed);
    window.addEventListener("popstate", syncPosition);
    return () => {
      window.removeEventListener("hashchange", changed);
      window.removeEventListener("popstate", syncPosition);
    };
  }, []);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    document.title = page + " · Genny";
  }, [page, tab]);

  const extracting = modal?.kind === "styles" && modal.view === "From image";
  const {
    items,
    setItems,
    library,
    profiles,
    reloadMetadata,
    rememberPrompt,
    rememberAsset,
    refresh,
    jobs,
    jobsDown,
    reloadJobs,
    offline,
    metadataDown,
    libraryDown,
    libraryLoaded,
  } = useStudioData(
    extracting || page === "Describe" || modal?.kind === "activity",
  );
  const reviews = useReviews((prompt) => {
    rememberPrompt(prompt);
    reloadJobs();
    void refresh().catch(() => {});
  });
  const description = useDescription(
    page === "Describe",
    reloadJobs,
    rememberAsset,
    refresh,
  );
  const saving = useStyleSave(rememberPrompt, refresh);
  const extraction = useDescription(
    extracting,
    reloadJobs,
    rememberAsset,
    refresh,
    "style",
  );
  const [stage, pick] = useState<Selection>();
  const selection = modal?.kind === "result" ? modal.selection : stage;
  function inspect(selection: Selection) {
    open({ kind: "result", selection });
  }
  const [edit, update] = useState(empty);
  const [previous, restore] = useState<{ edit: Editing; clean: Editing }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const clean = useRef(edit);
  useEffect(() => {
    if (items.length) pick((old) => old ?? { batchId: items[0].id, index: 0 });
  }, [items]);
  const current = items.find((b) => b.id === selection?.batchId);
  function go(destination: StudioMode, focusPrompt = false) {
    const hash = "#/" + destination.toLowerCase();
    const samePage = page === destination;
    if (location.hash !== hash) {
      push(hash);
    }
    open(undefined);
    requestAnimationFrame(() => {
      if (!focusPrompt) {
        if (samePage) heading.current?.focus();
        return;
      }
      field.current?.focus({ preventScroll: true });
      field.current?.scrollIntoView({ block: "center" });
    });
  }
  function navigate(batchId: string, index = 0) {
    pick({ batchId, index });
    go("Create");
  }
  function done(b: Batch) {
    setItems((old) => merge(old, [b]));
    pick({ batchId: b.id, index: 0 });
    clean.current = edit;
    workspace.current?.scrollTo({ top: 0 });
  }
  const generation = useGeneration(
    edit,
    profiles,
    items,
    library,
    done,
    reloadMetadata,
  );
  function canStyle(value: Editing) {
    return (
      !generation.blocked && value.kind !== "reroll" && !value.draft.mapped
    );
  }
  function showStyles(view: StyleView) {
    open({ kind: "styles", view });
  }
  function applyStyle(value?: StyleSelection) {
    if (!canStyle(edit)) return;
    update((current) =>
      canStyle(current)
        ? {
            ...current,
            chooseStyleAgain: false,
            draft: withStyle(current.draft, value),
          }
        : current,
    );
    if (page !== "Create") go("Create");
    else open(undefined);
  }
  function canReplace() {
    return (
      !generation.blocked &&
      (edit === clean.current || confirm("Replace the current draft?"))
    );
  }

  function installDraft(next: Editing, back = false) {
    restore(back ? (previous ?? { edit, clean: clean.current }) : undefined);
    clean.current = next;
    update(next);
  }
  function replace(next: Editing, back = false) {
    if (!canReplace()) return;
    installDraft(next, back);
    go("Create", true);
  }
  const snapshot = current?.snapshot;
  const batchDraft = useMemo(
    () => snapshot && editSnapshot(snapshot),
    [snapshot],
  );
  function editBatch(clear: boolean) {
    if (!current || !batchDraft) return;
    const { parentOutputId: parent, snapshot } = current;
    const instruction = snapshot.instruction ?? "";
    replace({
      ...(parent
        ? {
            kind: instruction ? ("refine" as const) : ("vary" as const),
            parent,
          }
        : { kind: "grid" as const }),
      instruction,
      draft: clear ? { ...batchDraft.draft, freeText: "" } : batchDraft.draft,
      chooseStyleAgain: batchDraft.chooseStyleAgain,
      overflow: clear ? undefined : batchDraft.overflow,
    });
  }
  function branch(kind: "reroll" | "vary" | "refine") {
    const parent = current?.slots[selection?.index ?? 0]?.outputId;
    if (!current || !batchDraft) return;
    if (kind === "reroll") {
      replace({
        kind,
        parent: current.parentOutputId,
        source: current.id,
        draft: { ...current.snapshot.draft, directives: undefined },
        instruction: current.snapshot.instruction ?? "",
      });
    } else if (parent) {
      replace(
        {
          kind,
          parent,
          ...batchDraft,
          instruction: "",
          ...(kind === "refine" && {
            draft: withStyle(batchDraft.draft),
            chooseStyleAgain: false,
          }),
        },
        kind === "refine",
      );
    }
  }
  const result =
    current && selection
      ? {
          batch: current,
          index: selection.index,
          pick,
          branch,
          blocked: generation.blocked,
        }
      : undefined;
  function replacesMain(next: Editing["draft"]) {
    return !!(
      next.mapped ||
      edit.overflow ||
      edit.draft.freeText.trim() ||
      next.savedPromptIds.length !== edit.draft.savedPromptIds.length
    );
  }
  function add(entry: Asset | SavedPrompt) {
    if (generation.blocked) return "Resolve the pending generation first.";
    if (edit.kind === "reroll") return "Start a new draft to add references.";
    const { draft, conflicts, error } = selectEntry(edit.draft, entry, library);
    if (error) return error;
    if (entry.role === "general" && replacesMain(draft))
      conflicts.push("main prompt");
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
  function apply(text: string, prompt?: SavedPrompt) {
    if (generation.blocked || text.length > 2048) return;
    const general = !prompt || prompt.role === "general";
    const starting = frozen ? editSnapshot(frozen) : edit;
    const { draft, conflicts, error } = selectEntry(
      starting.draft,
      prompt ?? {
        name: "Description",
        text,
        id: "",
        role: "general",
        archived: false,
      },
      library,
    );
    if (error) {
      alert(error);
      return;
    }
    if (
      edit.kind !== "grid" ||
      conflicts.length ||
      (general && replacesMain(draft))
    ) {
      if (
        !confirm(
          "Start a Create draft" +
            (general ? " with this main prompt" : " using " + prompt?.name) +
            (conflicts.length ? ", replacing " + conflicts.join(", ") : "") +
            "?",
        )
      )
        return;
    }
    restore(undefined);
    update({
      kind: "grid",
      instruction: "",
      draft: { ...draft, directives: undefined },
      chooseStyleAgain: starting.chooseStyleAgain,
      overflow: general ? undefined : starting.overflow,
    });
    go("Create");
  }
  const inline = tab === "uploads" || tab === "references";
  const frozen =
    edit.kind === "reroll"
      ? items.find((b) => b.id === edit.source)?.snapshot
      : undefined;
  const references = (
    <ReferenceLibrary
      canLeave={canLeaveLibrary}
      profileWarning={{ uncertain: uncertainProfile, warn: warnProfile }}
      library={library}
      key={tab ?? "quick"}
      inline={inline}
      images={tab === "uploads"}
      actions={{
        availability: libraryDown
          ? "failed"
          : libraryLoaded
            ? "ready"
            : "loading",
        uncertain: uncertainUpload,
        warn: warnUpload,
        remember: rememberAsset,
        prepare(role) {
          if (role === "character") return true;
          if (
            generation.blocked ||
            (role === "prompt-reference" &&
              (description.busy ||
                description.retrying ||
                Object.values(reviews.edits).some((e) => e.busy)))
          ) {
            alert("Resolve the pending request first.");
            return false;
          }
          if (
            role === "prompt-reference" &&
            description.choice.task &&
            reviews.edits[description.choice.task.id] &&
            !confirm("Leave the current prompt review?")
          )
            return false;
          return true;
        },
        pose(asset) {
          launch({ kind: "photo", asset });
        },
      }}
      output={modal?.kind === "references" ? modal.output : undefined}
      refresh={refresh}
      close={() => open(undefined)}
      add={add}
      describe={(assetId, role) => {
        description.choose({ assetId, role });
        go("Describe");
      }}
    />
  );
  return (
    <>
      <nav>
        <div>
          <b>✳︎</b> Genny <span>Image studio</span>
        </div>
        <div className="tabs">
          {pages.map((name) => (
            <a
              key={name}
              onClick={changeTab}
              href={"#/" + name.toLowerCase()}
              aria-current={page === name ? "page" : undefined}
            >
              {name}
            </a>
          ))}
        </div>
        <button
          onClick={() => {
            if (canNavigate()) open({ kind: "activity" });
          }}
        >
          Activity · {jobs.active.length} active · {jobs.review.length} review
        </button>
      </nav>
      <h1 className="sr" tabIndex={-1} ref={heading}>
        {page}
      </h1>
      {offline && <p role="alert">Connection interrupted. Reconnecting…</p>}
      {metadataDown && (
        <p role="alert">Model readiness could not refresh. Retrying…</p>
      )}
      {libraryDown && <p role="alert">Library unavailable. Retrying…</p>}
      {jobsDown && <p role="alert">Jobs unavailable. Retrying…</p>}
      {modal?.kind === "styles" && (
        <StyleDialog
          view={modal.view}
          show={showStyles}
          apply={applyStyle}
          blocked={!canStyle(edit)}
          close={() => open(undefined)}
          library={library}
          saving={saving}
          refresh={refresh}
          state={extraction}
          reviews={reviews}
          jobs={jobs}
          reload={reloadJobs}
        />
      )}
      {modal?.kind === "activity" && (
        <Dialog title="Activity" close={() => open(undefined)} className="jobs">
          <Jobs
            jobs={jobs}
            onSavedLink={() => {
              open(undefined);
              heading.current?.focus();
            }}
            assets={library.assets}
            batches={items}
            navigate={navigate}
            showStyles={() => showStyles("My styles")}
            reload={reloadJobs}
            describe={(job) => {
              if (job.target === "style") {
                extraction.follow(job);
                showStyles("From image");
                return;
              }
              description.follow(job);
              go("Describe");
            }}
          />
        </Dialog>
      )}
      {page === "Create" && (
        <main
          className="create"
          ref={workspace}
          onKeyDown={(e) => {
            if (
              !(e.target as Element).closest("dialog") &&
              (e.ctrlKey || e.metaKey) &&
              e.key === "Enter"
            ) {
              e.preventDefault();
              void generation.act();
            }
          }}
        >
          <Composer
            canLeavePose={canLeavePose}
            poseEditor={poseEditor}
            poseAssets={library.assets}
            remember={rememberAsset}
            refresh={refresh}
            setPoseEditor={setPoseEditor}
            styles={{ show: showStyles, apply: applyStyle }}
            edit={edit}
            add={add}
            update={update}
            library={
              frozen
                ? {
                    assets: frozen.inputs
                      .filter((i) => i.kind === "asset")
                      .map((i) => i.asset),
                    prompts: frozen.prompts,
                    presets: [],
                  }
                : library
            }
            profiles={profiles}
            open={() => open({ kind: "references" })}
            field={field}
            back={
              previous
                ? () => {
                    if (!canReplace()) return;
                    clean.current = previous.clean;
                    update(previous.edit);
                    restore(undefined);
                  }
                : undefined
            }
            generation={generation}
            reset={() => {
              const next = empty();
              replace(next);
            }}
          />
          <HeroStage
            result={result}
            generation={generation}
            edit={edit}
            inspect={() => selection && inspect(selection)}
            reload={reloadJobs}
          />
          <RecentRail
            items={items}
            selection={selection}
            pick={pick}
            blocked={generation.blocked}
          />
        </main>
      )}
      {modal?.kind === "result" && result && batchDraft && (
        <ResultInspector
          reload={reloadJobs}
          items={items}
          {...result}
          pick={inspect}
          batchDraft={batchDraft}
          editBatch={editBatch}
          navigate={navigate}
          close={() => open(undefined)}
          save={(output) => open({ kind: "references", output })}
        />
      )}
      {page === "Library" && (
        <main className="library-page">
          <div
            className="library-tabs"
            role="navigation"
            aria-label="Library sections"
          >
            {Object.entries(tabs).map(([key, title]) => (
              <a
                key={key}
                onClick={changeTab}
                href={"#/library?tab=" + key}
                aria-current={key === tab ? "location" : undefined}
              >
                {title}
              </a>
            ))}
          </div>
          {(tab === "results" || tab === "descriptions") && (
            <RecentRail
              key={tab}
              view={tab}
              items={items}
              prompts={
                tab === "descriptions"
                  ? library.prompts.filter((p) => p.role !== "style")
                  : undefined
              }
              blocked={generation.blocked}
              selection={selection}
              pick={inspect}
              apply={
                tab === "descriptions" ? (p) => apply(p.text, p) : undefined
              }
            />
          )}
          {tab === "poses" && (
            <SavedPoses
              launch={launch}
              blocked={generation.blocked}
              canLeave={canLeaveLibrary}
            />
          )}
          {inline && references}
        </main>
      )}
      {page === "Describe" && (
        <main className="describe">
          <DescribePanel
            state={description}
            assets={library.assets}
            prompts={library.prompts}
            jobs={jobs}
            reviews={reviews}
            reload={reloadJobs}
            blocked={generation.blocked}
            apply={apply}
          />
        </main>
      )}
      {modal?.kind === "references" && !inline && references}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Studio />);
