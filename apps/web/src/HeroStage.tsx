import { canRetryState, imageUrl, turbo, type Batch } from "@genny/contracts";
import { useRef } from "react";
import { Action, batchIntent } from "./Jobs.js";
import type { Generation, Editing } from "./useGeneration.js";

export type Selection = { batchId: string; index: number };
export type ResultProps = {
  batch: Batch;
  index: number;
  pick: (selection: Selection) => void;
  branch: (kind: "vary" | "refine" | "reroll") => void;
  blocked: boolean;
};
export function Strip({
  batch,
  index,
  pick,
}: Pick<ResultProps, "batch" | "index" | "pick">) {
  return (
    <div className="strip" aria-label="Results">
      {batch.slots.map((slot) => {
        const last = slot.attempts.at(-1)!;
        return (
          <button
            key={slot.index}
            aria-label={"Result " + (slot.index + 1) + " · " + last.state}
            aria-pressed={slot.index === index}
            onClick={() => pick({ batchId: batch.id, index: slot.index })}
          >
            {slot.outputId ? (
              <img className="photo" alt="" src={imageUrl(slot.outputId)} />
            ) : (
              <span>
                {slot.index + 1} · {last.state}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
export function metadata(batch: Batch) {
  const { settings, draft } = batch.snapshot;
  return [
    draft.model === turbo ? "Turbo Heretic" : "Qwen Image 2.1",
    settings.width + " × " + settings.height,
    settings.steps + " steps",
    batch.status,
  ].join(" · ");
}
export function HeroStage({
  result,
  inspect,
  generation: g,
  edit,
  reload,
}: {
  result?: ResultProps;
  inspect: () => void;
  generation: Generation;
  edit: Editing;
  reload: (response?: unknown) => void;
}) {
  const batch = result?.batch;
  const slot = result?.batch.slots[result.index];
  const last = slot?.attempts.at(-1);
  const start = useRef(0);
  return (
    <section className="stage">
      <div
        className={"frame" + (!batch ? " blank" : "")}
        onTouchStart={(e) => (start.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          const delta = start.current - e.changedTouches[0].clientX;
          if (result && Math.abs(delta) > 60) {
            const index = result.index + Math.sign(delta);
            if (result.batch.slots[index])
              result.pick({ batchId: result.batch.id, index });
          }
        }}
      >
        {slot?.outputId ? (
          <button className="hero" onClick={inspect}>
            <img
              src={imageUrl(slot.outputId)}
              alt={"Expand result " + (slot.index + 1)}
            />
          </button>
        ) : (
          <div role="status">
            {last ? (
              <>
                <strong>
                  {last.cancelRequested ? "Stopping…" : last.state}
                </strong>
                <p>{last.reason}</p>
              </>
            ) : (
              <>
                <svg
                  aria-hidden="true"
                  width="44"
                  height="44"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                >
                  <rect x="3" y="3" width="18" height="18" rx="4" />
                  <circle cx="9" cy="9" r="2" />
                  <path d="M3 18l5-5 4 4 5-6 4 5" />
                </svg>
                <p>Your images will appear here</p>
              </>
            )}
          </div>
        )}
      </div>
      {result && batch && (
        <>
          <div className="tools">
            <Strip {...result} />
            <button onClick={inspect}>Result options</button>
          </div>
          <div className="meta">
            <small>{metadata(batch)}</small>
            {batch.status === "active" && (
              <Action
                path={"batches/" + batch.id + "/cancel"}
                label="Cancel remaining"
                intent={batchIntent(batch)}
                reload={reload}
              />
            )}
            {batch.slots.map((s) => {
              const a = s.attempts.at(-1)!;
              return (
                canRetryState(a.state) && (
                  <span className="tile" key={s.index}>
                    #{s.index + 1} {a.state}{" "}
                    <Action
                      path={
                        "batches/" + batch.id + "/slots/" + s.index + "/retry"
                      }
                      intent={a.id}
                      label="Retry"
                      reload={reload}
                    />
                  </span>
                )
              );
            })}
          </div>
        </>
      )}
      <div className="dock">
        <button
          className="primary"
          disabled={g.busy || (!g.uncertain && !!g.issue)}
          onClick={() => void g.act()}
        >
          {g.busy
            ? "Working…"
            : g.uncertain
              ? "Retry acknowledgement"
              : edit.kind === "refine"
                ? "Generate edit (1)"
                : "Generate 4"}
        </button>
        {result && (
          <>
            <button
              disabled={
                g.blocked ||
                !slot?.outputId ||
                (edit.kind === "refine" && edit.parent === slot.outputId)
              }
              onClick={() => result.branch("refine")}
            >
              Edit
            </button>
            <button
              aria-label="Expand"
              disabled={!slot?.outputId}
              onClick={inspect}
            >
              ⤢
            </button>
          </>
        )}
      </div>
    </section>
  );
}
