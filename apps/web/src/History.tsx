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
  return (
    <section>
      <h1 tabIndex={-1}>History</h1>
      {!items.length && <p>Generated images will appear here.</p>}
      {current?.sourceBatchId && (
        <button onClick={() => select(current.sourceBatchId!)}>
          ← Source batch
        </button>
      )}
      <div className="results">
        {items.map((b) => (
          <button
            className="history"
            key={b.id}
            aria-current={b === current}
            onClick={() => select(b.id)}
          >
            {b.slots[0].outputId && (
              <img loading="lazy" alt="" src={imageUrl(b.slots[0].outputId)} />
            )}
            <span>
              {b.sourceBatchId === current?.id && current ? "↳ " : ""}
              {b.kind} · {b.status}
              <small>
                {b.snapshot.draft.model} ·{" "}
                {b.slots.length === 1 ? "1 image" : b.slots.length + " images"}
              </small>
              <small>{b.snapshot.text.slice(0, 70)}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
