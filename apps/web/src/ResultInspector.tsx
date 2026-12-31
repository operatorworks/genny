import { HandTools } from "./HandTools.js";
import { Compare } from "./Compare.js";
import { roleName, imageUrl } from "@genny/contracts";

import type { editSnapshot } from "./draft.js";
import { Strip, metadata, type ResultProps } from "./HeroStage.js";
import { Dialog } from "./Dialog.js";
export function ResultInspector(
  props: ResultProps & {
    reload: (b: import("@genny/contracts").Batch) => void;
    items: import("@genny/contracts").Batch[];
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
  const style = current.snapshot.draft.style;
  const mapped = current.snapshot.draft.mapped;
  const batchText = batchDraft?.overflow ?? batchDraft?.draft.freeText;

  return (
    <Dialog title="Result details" close={close} className="inspector">
      <section>
        {url ? (
          <Compare key={url} batch={current} url={url} items={props.items} />
        ) : (
          <p>{slot.attempts.at(-1)?.state}</p>
        )}
        <Strip {...props} />
        {mapped && url && (
          <HandTools
            key={current.id}
            batch={current}
            items={props.items}
            reload={props.reload}
          />
        )}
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
          {!current.snapshot.region && (
            <div className="row">
              {!mapped && (
                <>
                  <button disabled={!url} onClick={() => branch("refine")}>
                    Edit
                  </button>
                  <button disabled={!url} onClick={() => branch("vary")}>
                    Vary 4
                  </button>
                </>
              )}
              <button onClick={() => branch("reroll")}>
                {mapped ? "Repeat" : "↻ Reroll 4"}
              </button>
            </div>
          )}
          {batchDraft && !current.snapshot.region && (
            <div className="batch-prompt">
              <strong>Prompt used for this batch</strong>
              <p>{batchText?.trim() ? batchText : "No main prompt"}</p>
              {style && (
                <p>
                  <strong>Art style · {style.name}</strong>
                  <br />
                  {style.text}
                </p>
              )}
              {mapped?.scene.objects?.map((o) => (
                <div className="chip" key={o.id}>
                  Object · {o.label}
                </div>
              ))}
              {mapped &&
                mapped.scene.figures.map((f) => {
                  const b = mapped.bindings.find((x) => x.figureId === f.id)!;
                  const a = current.snapshot.characters?.find(
                    (c) => c.asset.id === b.characterAssetId,
                  )?.asset;
                  return (
                    <div className="chip" key={f.id}>
                      {a && <img alt="" src={a.imageUrl} />}
                      <span>
                        {f.label} · {a?.name}
                        {Object.entries(b.overrides ?? {}).map(([k, v]) => (
                          <small key={k}>
                            {k} · {v}
                          </small>
                        ))}
                      </span>
                    </div>
                  );
                })}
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
                {i + 1} · {asset.role} / {asset.name}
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
