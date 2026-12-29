import { castSubject, roleName, imageUrl } from "@genny/contracts";
import { interactionLabels } from "./CastEditor.js";
import type { editSnapshot } from "./draft.js";
import { Strip, metadata, type ResultProps } from "./HeroStage.js";
import { Dialog } from "./Dialog.js";
export function ResultInspector(
  props: ResultProps & {
    batchDraft: ReturnType<typeof editSnapshot>;
    editBatch: (clear: boolean) => void;
    navigate: (id: string) => void;
    save: (url: string) => void;
    close: () => void;
  },
) {
  const {
    batch: current,
    index,
    branch,
    editBatch,
    navigate,
    save,
    blocked,
    close,
  } = props;
  const slot = current.slots[index],
    url = slot.outputId && imageUrl(slot.outputId);
  const { batchDraft } = props;
  const batchCast = batchDraft?.draft.cast;
  const batchText = batchDraft?.overflow ?? batchDraft?.draft.freeText;

  return (
    <Dialog title="Result details" close={close} className="inspector">
      <section>
        {url ? (
          <img className="full" src={url} alt="Full result" />
        ) : (
          <p>{slot.attempts.at(-1)?.state}</p>
        )}
        <Strip {...props} />
        <p>{metadata(current)}</p>
        {url && (
          <div className="row">
            <a download="genny.png" href={url}>
              Download PNG
            </a>
            <button onClick={() => save(url)}>Save reference</button>
          </div>
        )}
      </section>
      <section>
        <fieldset disabled={blocked}>
          <div className="row">
            <button disabled={!url} onClick={() => branch("refine")}>
              Edit
            </button>
            <button disabled={!url} onClick={() => branch("vary")}>
              Vary 4
            </button>
            <button onClick={() => branch("reroll")}>↻ Reroll 4</button>
          </div>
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
        </fieldset>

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
          {current.snapshot.inputs.map((input, i) => {
            const asset =
              input.kind === "asset"
                ? input.asset
                : { role: "board", name: "Pose and portraits" };
            return (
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
            );
          })}
          {current.slots.map((s) => (
            <p key={s.index}>{s.attempts.at(-1)?.effectivePrompt}</p>
          ))}
        </details>

        {current?.sourceBatchId && (
          <button onClick={() => navigate(current.sourceBatchId!)}>
            ← Source batch
          </button>
        )}
      </section>
    </Dialog>
  );
}
