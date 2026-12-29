import { Action, batchIntent } from "./Jobs.js";
import { useState, useRef } from "react";
import { canRetryState, imageUrl, type Batch } from "@genny/contracts";
import { api } from "./api.js";
export function BatchGrid({
  batch,
  branch,
  save,
  done,
}: {
  batch?: Batch;
  branch: (id: string, kind: "vary" | "refine") => void;
  save: (url: string) => void;
  done: (b: Batch) => void;
}) {
  const full = useRef<HTMLDialogElement>(null);
  const [url, show] = useState(""),
    [error, report] = useState("");
  function reload() {
    if (!batch) return;
    report("");
    void api<Batch>("batches/" + batch.id)
      .then(done)
      .catch((e) => report(e.message));
  }
  return (
    <>
      {batch?.status === "active" && (
        <Action
          path={"batches/" + batch.id + "/cancel"}
          label="Cancel remaining"
          intent={batchIntent(batch)}
          reload={reload}
        />
      )}
      <div className="grid">
        {Array.from({ length: batch?.slots.length ?? 4 }, (_, i) => {
          const slot = batch?.slots[i],
            attempt = slot?.attempts.at(-1),
            id = slot?.outputId;
          return (
            <article key={i} className="tile">
              {id ? (
                <>
                  <button
                    className="photo"
                    onClick={() => {
                      show(imageUrl(id));
                      full.current?.showModal();
                    }}
                  >
                    <img src={imageUrl(id)} alt={"Open result " + (i + 1)} />
                  </button>
                  <div className="row">
                    <button onClick={() => branch(id, "vary")}>Vary 4</button>
                    <button onClick={() => branch(id, "refine")}>
                      Refine 1
                    </button>
                  </div>
                </>
              ) : (
                <div className="empty">
                  <b>0{i + 1}</b>
                  {attempt && (
                    <>
                      <span>
                        {attempt.cancelRequested ? "Stopping…" : attempt.state}{" "}
                        {attempt.reason}
                      </span>
                      {batch && canRetryState(attempt.state) && (
                        <Action
                          path={
                            "batches/" + batch.id + "/slots/" + i + "/retry"
                          }
                          intent={attempt.id}
                          label="Retry"
                          reload={reload}
                        />
                      )}
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      <dialog ref={full}>
        <img alt="Full result" src={url || undefined} />
        <div className="row">
          <a download="genny.png" href={url}>
            Download PNG
          </a>
          <button
            onClick={() => {
              full.current?.close();
              save(url);
            }}
          >
            Save reference
          </button>
          <button onClick={() => full.current?.close()}>Close</button>
        </div>
      </dialog>
    </>
  );
}
