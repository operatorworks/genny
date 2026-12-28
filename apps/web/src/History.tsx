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
      <h2>History</h2>
      {current?.sourceBatchId && (
        <button onClick={() => select(current.sourceBatchId!)}>
          ← Source batch
        </button>
      )}
      {items.map((b) => (
        <button
          className="history"
          key={b.id}
          aria-current={b === current}
          onClick={() => select(b.id)}
        >
          {b.slots[0].outputId && (
            <img alt="" src={imageUrl(b.slots[0].outputId)} />
          )}
          <span>
            {b.sourceBatchId === current?.id && current ? "↳ " : ""}
            {b.kind} · {b.status}
            <small>{b.snapshot.text.slice(0, 70)}</small>
          </span>
        </button>
      ))}
    </section>
  );
}
