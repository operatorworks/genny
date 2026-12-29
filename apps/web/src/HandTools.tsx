import {
  type Batch,
  type Command,
  type Preview,
  type Submit,
} from "@genny/contracts";
import { useState } from "react";
import { api } from "./api.js";
type Plan = { preview: Preview; body: Submit };
export function HandTools({
  batch,
  items,
  reload,
}: {
  batch: Batch;
  items: Batch[];
  reload: (b: Batch) => void;
}) {
  const [plans, set] = useState<Plan[]>([]),
    [busy, working] = useState(false),
    [message, report] = useState("");
  const [mirror, flip] = useState(true);
  const details = items.filter(
    (b) => b.snapshot.region && b.parentOutputId === batch.slots[0].outputId,
  );
  const parts = details.filter(
    (b) => b.slots[0].outputId && !!b.snapshot.region?.mirror === mirror,
  );
  const url =
    "/api/v1/batches/" +
    batch.id +
    "/composite?parts=" +
    parts.map((b) => b.id).join(",");
  async function run(task: () => Promise<void>) {
    working(true);
    report("");
    try {
      await task();
    } catch (e) {
      report((e as Error).message);
    } finally {
      working(false);
    }
  }
  async function prepare() {
    const commands = await api<Command[]>("batches/" + batch.id + "/hands", {
      mirror,
    });
    const next: Plan[] = [];
    for (const command of commands) {
      const preview = await api<Preview>("preview", command);
      next.push({
        preview,
        body: {
          command,
          digest: preview.digest,
          directives: [],
          expectedRevision: preview.revision,
        },
      });
    }
    set(next);
    if (!next.length)
      report("No joined wrists found. Shoulder contacts stay unchanged.");
  }
  return (
    <details>
      <summary>Refine joined hands</summary>
      <fieldset disabled={busy}>
        <p>
          Each grip uses one additional Heretic edit. Check the combined image
          before saving.
        </p>
        <label>
          <input
            style={{ width: "auto" }}
            type="checkbox"
            checked={mirror}
            onChange={(e) => {
              flip(e.target.checked);
              set([]);
              report("");
            }}
          />{" "}
          Mirror crops for standing groups
        </label>
        <button onClick={() => void run(prepare)}>Review hand edits</button>
        {plans.map(({ preview, body }, i) => (
          <div key={preview.digest}>
            <p>{preview.effectivePrompts[0]}</p>
            <button
              onClick={() =>
                void run(async () => {
                  const result = await api<Batch>(
                    "batches",
                    body,
                    "hands-" + preview.digest,
                  );
                  report("Grip " + (i + 1) + " · " + result.status);
                  reload(result);
                })
              }
            >
              Apply grip {i + 1}
            </button>
          </div>
        ))}
      </fieldset>
      {message && <small role="status">{message}</small>}
      {parts.length > 0 && (
        <>
          <img style={{ width: "100%" }} src={url} alt="Combined hand edits" />
          <a href={url} download="pose.png">
            Download combined PNG
          </a>
        </>
      )}
    </details>
  );
}
