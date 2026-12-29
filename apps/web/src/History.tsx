import { useState } from "react";
import { imageUrl, type Batch } from "@genny/contracts";
export function History({
  items,
  select,
  current,
}: {
  items: Batch[];
  select: (id: string) => void;
  current?: Batch;
}) {
  const [status, filter] = useState("");
  return (
    <section>
      <h1 tabIndex={-1}>History</h1>
      <label>
        Batch status
        <select value={status} onChange={(e) => filter(e.target.value)}>
          <option value="">All</option>
          {["active", "partial", "complete", "cancelled", "failed"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {!items.length && <p>Generated images will appear here.</p>}
      {current?.sourceBatchId && (
        <button onClick={() => select(current.sourceBatchId!)}>
          ← Source batch
        </button>
      )}
      <div className="results">
        {items
          .filter((b) => !status || b.status === status)
          .map((b) => (
            <button
              className="history"
              key={b.id}
              aria-current={b === current}
              onClick={() => select(b.id)}
            >
              {b.slots[0].outputId && (
                <img
                  loading="lazy"
                  alt=""
                  src={imageUrl(b.slots[0].outputId)}
                />
              )}
              <span>
                {b.sourceBatchId === current?.id && current ? "↳ " : ""}
                {b.kind} · {b.status}
                <small>
                  {b.snapshot.draft.model} ·{" "}
                  {b.slots.length === 1
                    ? "1 image"
                    : b.slots.length + " images"}
                </small>
                <small>
                  {
                    b.slots.filter(
                      (s) => s.attempts.at(-1)?.state === "cancelled",
                    ).length
                  }{" "}
                  cancelled · {b.snapshot.text.slice(0, 70)}
                </small>
              </span>
            </button>
          ))}
      </div>
    </section>
  );
}
