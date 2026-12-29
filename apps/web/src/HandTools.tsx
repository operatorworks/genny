import type { Batch, Command, Preview, Submit } from "@genny/contracts";
import { useState } from "react";
import { api, ApiError } from "./api.js";

type Plan = { key: string; body: Submit; prompt: string; submitted?: boolean };
// Reopening the inspector must retain a lost receipt until the server acknowledges it.
const pending = new Map<string, Plan>();
export function reviewGrip(command: Command, preview: Preview): Plan {
  return (
    pending.get(preview.digest) ?? {
      key: crypto.randomUUID(),
      prompt: preview.effectivePrompts[0],
      body: {
        command,
        digest: preview.digest,
        directives: [],
        expectedRevision: preview.revision,
      },
    }
  );
}
export async function submitGrip(plan: Plan) {
  const { body, key } = plan;
  pending.set(body.digest, plan);
  try {
    const result = await api<Batch>("batches", body, key);
    pending.delete(body.digest);
    return result;
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) pending.delete(body.digest);
    throw e;
  }
}

// History is newest first. A new crop replaces any older edit of the same hand.
export function gripParts(
  history: Batch[],
  parent: string | undefined,
  mirror: boolean,
) {
  const parts: { id: string; left: number; top: number }[] = [];
  for (const b of history) {
    const region = b.snapshot.region;
    if (
      !parent ||
      !region ||
      b.parentOutputId !== parent ||
      !b.slots[0].outputId ||
      !!region.mirror !== mirror
    )
      continue;
    if (
      parts.some(
        (p) => Math.hypot(p.left - region.left, p.top - region.top) < 56,
      )
    )
      continue;
    parts.push({ id: b.id, ...region });
    if (parts.length === 3) break;
  }
  return parts.map((p) => p.id);
}
function Composite({ url }: { url: string }) {
  const [failed, fail] = useState(false);
  if (failed)
    return (
      <p role="alert">
        Could not combine these edits.{" "}
        <button onClick={() => fail(false)}>Retry preview</button>
      </p>
    );
  return (
    <>
      <img
        style={{ width: "100%" }}
        src={url}
        alt="Combined hand edits"
        onError={() => fail(true)}
      />
      <a href={url} download="pose.png">
        Download combined PNG
      </a>
    </>
  );
}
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
  const parts = gripParts(items, batch.slots[0].outputId, mirror);
  const waiting = plans.find((p) => pending.has(p.body.digest));
  const url =
    "/api/v1/batches/" + batch.id + "/composite?parts=" + parts.join(",");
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
      next.push(reviewGrip(command, preview));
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
            disabled={!!waiting}
            checked={mirror}
            onChange={(e) => {
              flip(e.target.checked);
              set([]);
              report("");
            }}
          />{" "}
          Mirror crops for standing groups
        </label>
        <button disabled={!!waiting} onClick={() => void run(prepare)}>
          Review hand edits
        </button>
        {plans.map((plan, i) => (
          <div key={plan.key}>
            <p>{plan.prompt}</p>
            <button
              disabled={plan.submitted || (!!waiting && waiting !== plan)}
              onClick={() =>
                void run(async () => {
                  const result = await submitGrip(plan);
                  set((old) =>
                    old.map((p) =>
                      p === plan ? { ...p, submitted: true } : p,
                    ),
                  );
                  report("Grip " + (i + 1) + " · " + result.status);
                  reload(result);
                })
              }
            >
              {waiting === plan
                ? "Retry acknowledgement"
                : plan.submitted
                  ? "Submitted grip " + (i + 1)
                  : "Apply grip " + (i + 1)}
            </button>
          </div>
        ))}
      </fieldset>
      {message && <small role="status">{message}</small>}
      {parts.length > 0 && <Composite key={url} url={url} />}
    </details>
  );
}
