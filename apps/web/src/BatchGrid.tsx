import { Action, batchIntent } from "./Jobs.js";
import { useState, useRef } from "react";
import { imageUrl, type Batch } from "@genny/contracts";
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
  const keys = useRef(new Map<string, string>());
  return (
    <>
      {batch?.status === "active" && (
        <Action
          path={"batches/" + batch.id + "/cancel"}
          label="Cancel remaining"
          intent={batchIntent(batch)}
          reload={() =>
            void api<Batch>("batches/" + batch.id)
              .then(done)
              .catch((e) => report(e.message))
          }
        />
      )}
      <div className="grid">
        {Array.from({ length: batch?.slots.length ?? 4 }, (_, i) => {
          const slot = batch?.slots[i],
            attempt = slot?.attempts.at(-1),
            id = slot?.outputId;
          async function retry() {
            if (!batch || !attempt) return;
            const key = keys.current.get(attempt.id) ?? crypto.randomUUID();
            keys.current.set(attempt.id, key);
            report("");
            try {
              done(
                await api(
                  "batches/" + batch.id + "/slots/" + i + "/retry",
                  {},
                  key,
                ),
              );
            } catch (e) {
              report((e as Error).message);
            }
          }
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
                      {["failed", "interrupted", "cancelled"].includes(
                        attempt.state,
                      ) && <button onClick={retry}>Retry</button>}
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
