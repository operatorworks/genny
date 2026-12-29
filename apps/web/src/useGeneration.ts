import {
  base,
  turbo,
  Directives,
  roles,
  imageIds,
  type Batch,
  type Command,
  type QualifiedProfile,
  type Preview,
  RecipeDraft,
  type Submit,
} from "@genny/contracts";
import { useLayoutEffect, useRef, useState } from "react";

import type { Library } from "./ReferenceLibrary.js";
import { api, ApiError } from "./api.js";
export type Editing = {
  draft: RecipeDraft;
  overflow?: string;
  instruction: string;
} & (
  | { kind: "grid"; parent?: never }
  | { kind: "refine" | "vary"; parent: string }
  | { kind: "reroll"; source: string; parent?: string }
);

export function modelName(model: RecipeDraft["model"]) {
  return model === turbo ? "Turbo Heretic" : "Qwen Image 2.1";
}

export function generation(
  edit: Editing,
  profiles: QualifiedProfile[],
  items: Batch[],
) {
  const { kind, draft, parent, instruction } = edit;
  const count = draft.mapped
    ? 1
    : roles.flatMap((r) => imageIds(draft, r)).length;
  const total = count + Number(!!parent);
  const profile = profiles.find(
    (p) =>
      p.model === draft.model &&
      p.count === total &&
      (!draft.mapped || p.action === "edit"),
  );
  const switchToBase =
    !draft.mapped &&
    draft.model === turbo &&
    kind !== "reroll" &&
    !profile?.available &&
    profiles.some((p) => p.model === base && p.count === total && p.available);
  function validate() {
    if (kind === "reroll" && !items.some((b) => b.id === edit.source))
      return "Choose a source batch.";
    if (
      (kind === "vary" || kind === "refine") &&
      (!parent ||
        !items.some((b) => b.slots.some((s) => s.outputId === parent)))
    )
      return "Choose a finished image.";
    if (instruction.trim().length > 2048)
      return "Shorten the instruction to 2048 characters.";
    if (edit.overflow !== undefined)
      return "Shorten the main prompt to 2048 characters or replace it.";
    if (draft.directives && !Directives.safeParse(draft.directives).success)
      return "Give all four directions distinct text, up to 2048 characters each.";
    if (draft.mapped) {
      const { scene, bindings } = draft.mapped;
      if (kind !== "grid" && kind !== "reroll")
        return "Start a new pose or repeat the saved result.";
      if (scene.expectedCount && scene.expectedCount !== scene.figures.length)
        return "Match the figure count or revise the target.";
      if (bindings.length !== scene.figures.length)
        return "Assign one portrait to each figure.";
      if (!RecipeDraft.safeParse(draft).success)
        return "Check torso joints, distinct portraits and directions.";
    }
    if (count > 9) return "Remove references to keep nine or fewer.";
    if (switchToBase)
      return "Turbo unavailable for these inputs. Switch to base Qwen to keep your references.";
    if (!total && !draft.freeText.trim() && !draft.savedPromptIds.length)
      return "Write a prompt or add a reference.";
    if (kind === "refine" && !instruction.trim())
      return "Describe the change to make.";
    if (!profile?.available)
      return (
        profile?.reason ??
        "No qualified profile for these inputs. Change model or reference count."
      );
    return "";
  }
  const issue = validate();
  const locked = kind === "reroll";
  const command: Command =
    kind === "grid"
      ? { kind, draft }
      : kind === "reroll"
        ? { kind, batchId: edit.source, directives: draft.directives }
        : kind === "vary"
          ? { kind, draft, parentOutputId: parent }
          : { kind, draft, parentOutputId: parent, instruction };

  return {
    issue,
    profile,
    total,
    count,
    switchToBase,
    locked,
    command: issue ? undefined : command,
  };
}
type Request = { body: Submit; preview: Preview; key: string };
export function useGeneration(
  edit: Editing,
  profiles: QualifiedProfile[],
  items: Batch[],
  library: Library,
  done: (b: Batch) => void,
  reload: () => void,
) {
  const state = generation(edit, profiles, items);
  const { profile, command } = state;
  const { draft } = edit;
  const origin = draft.mapped?.scene.origin;
  const refs =
    draft.mapped && edit.kind !== "reroll"
      ? [
          ...draft.mapped.bindings.map((b) => b.characterAssetId),
          ...(origin?.kind === "photo" ? [origin.assetId] : []),
        ].map((id) => library.assets.find((a) => a.id === id && !a.archived))
      : [];
  if (refs.some((a) => !a))
    state.issue = "Restore or replace unavailable pose and portrait photos.";
  if (state.issue) state.command = undefined;
  const selection = JSON.stringify([
    refs,
    profile,
    draft.savedPromptIds.map((id) => library.prompts.find((p) => p.id === id)),
    roles
      .flatMap((role) => imageIds(draft, role))
      .map((id) => library.assets.find((a) => a.id === id)),
    profile?.revision,
    profile?.available,
  ]);

  const [preview, previewed] = useState<Request>();
  const [approved, approve] = useState<string>();
  const [pending, freeze] = useState<Request>();
  const [error, report] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, working] = useState(false);
  const epoch = useRef(0);
  const sending = useRef(false);
  useLayoutEffect(() => {
    epoch.current++;
    approve(undefined);
    previewed(undefined);
  }, [edit, selection]);
  async function act(previewOnly = false) {
    if (sending.current || (pending ? previewOnly : !command || !!state.issue))
      return;
    sending.current = true;
    working(true);
    report("");
    setConflict(false);
    const version = epoch.current;
    try {
      let request = pending ?? preview;
      if (!request && command) {
        const result = await api<Preview>("preview", command);
        if (version !== epoch.current) {
          report("Inputs changed. Preview again.");
          return;
        }
        request = {
          key: crypto.randomUUID(),
          preview: result,
          body: {
            command,
            directives: result.directives,
            expectedRevision: result.revision,
            digest: result.digest,
          },
        };
        previewed(request);
        if (draft.mapped) return;
      }
      if (
        !request ||
        previewOnly ||
        (!pending && draft.mapped && approved !== request.body.digest)
      )
        return;
      approve(undefined);
      freeze(request);
      const batch = await api<Batch>("batches", request.body, request.key);
      freeze(undefined);
      previewed(undefined);
      done(batch);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        freeze(undefined);
        previewed(undefined);
        if (e.status === 409) {
          setConflict(true);
          reload();
        }
      }
      report((e as Error).message);
    } finally {
      sending.current = false;
      working(false);
    }
  }
  function discard() {
    if (
      !sending.current &&
      confirm(
        "This batch may already exist. Check recent results before generating again. Discard the pending receipt?",
      )
    ) {
      freeze(undefined);
      previewed(undefined);
      report("");
    }
  }
  return {
    ...state,
    act,
    busy,
    blocked: busy || !!pending,
    uncertain: !!pending && !busy,
    discard,
    error,
    conflict,
    reload,
    approved: !!preview && approved === preview.body.digest,
    approve: (value: boolean) =>
      approve(value ? preview?.body.digest : undefined),
    prepared: preview,
  };
}
export type Generation = ReturnType<typeof useGeneration>;
