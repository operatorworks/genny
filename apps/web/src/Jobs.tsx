import { useEffect, useState, useRef } from "react";
import {
  imageUrl,
  type JobSummary,
  type JobDetail,
  type ReviewEdit,
  type Asset,
  type Batch,
} from "@genny/contracts";
import { api, ApiError } from "./api.js";
import { roleName } from "./draft.js";

export function TextCost({ text }: { text: string }) {
  const bytes = new TextEncoder().encode(text).length;
  return (
    <small>
      {bytes} UTF-8 bytes
      {bytes > 240
        ? " · Long description. Shorten it to leave space for the rest of your prompt."
        : ""}
    </small>
  );
}
export type JobLists = Record<"active" | "review" | "recent", JobSummary[]>;
// Keep an unacknowledged intent across navigation, but never replay it
// against a newer attempt of the same tile or batch.
const pendingKeys = new Map<string, { intent: string; key: string }>();
export function batchIntent(batch: Batch) {
  return batch.slots.map((slot) => slot.attempts.at(-1)!.id).join("/");
}
export function Action({
  path,
  intent = path,
  label,
  reload,
}: {
  path: string;
  intent?: string;
  label: string;
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, report] = useState("");
  return (
    <>
      <button
        disabled={busy}
        onClick={async () => {
          const prior = pendingKeys.get(path);
          const key =
            prior?.intent === intent ? prior.key : crypto.randomUUID();
          pendingKeys.set(path, { intent, key });
          setBusy(true);
          report("");
          try {
            await api(path, {}, key);
            if (pendingKeys.get(path)?.key === key) pendingKeys.delete(path);
          } catch (e) {
            report((e as Error).message);
          } finally {
            setBusy(false);
            reload();
          }
        }}
      >
        {label}
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}

type Edit = ReviewEdit & {
  error?: string;
  busy?: boolean;
  key?: string;
  remote?: ReviewEdit;
};
type Task = Extract<JobDetail, { kind: "describe" }>;
function draft(task: Task): ReviewEdit {
  return {
    revision: task.revision,
    name: task.editedName ?? task.origin,
    text: task.editedText ?? task.generatedText ?? "",
  };
}
export function useReviews(saved: () => void) {
  const edits = useRef<Record<string, Edit>>({});
  const [, render] = useState(0);
  function change(id: string, edit?: Edit) {
    if (edit) edits.current[id] = edit;
    else delete edits.current[id];
    render((i) => i + 1);
  }
  async function persist(id: string, save = false) {
    const local = edits.current[id];
    if (!local || local.busy) return;
    const { revision, text, name } = local;
    const key = save ? (local.key ?? crypto.randomUUID()) : undefined;
    const path = "jobs/describe/" + id;
    change(id, { ...local, key, busy: true, error: undefined });
    try {
      if (save) {
        await api(path + "/review/save", { revision, text, name }, key);
        saved();
      } else
        await api(
          path + "/review",
          { revision, text, name },
          undefined,
          "PATCH",
        );
      change(id);
    } catch (e) {
      const error = (e as Error).message;
      change(id, { ...local, key, busy: false, error });
      if (e instanceof ApiError && e.status === 409) {
        const remote = await api<Task>(path).catch(() => undefined);
        if (remote && edits.current[id]?.revision === local.revision)
          change(id, { ...edits.current[id], remote: draft(remote) });
      }
    }
  }
  useEffect(() => {
    function leave() {
      for (const id of Object.keys(edits.current))
        if (!edits.current[id].error) void persist(id);
    }
    function warn(e: BeforeUnloadEvent) {
      if (Object.keys(edits.current).length) e.preventDefault();
    }
    window.addEventListener("hashchange", leave);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("hashchange", leave);
      window.removeEventListener("beforeunload", warn);
    };
  }, []);
  return { edits: edits.current, change, persist };
}
type Reviews = ReturnType<typeof useReviews>;
function Review({
  id,
  reviews,
  name,
}: {
  id: string;
  reviews: Reviews;
  name?: string;
}) {
  const [task, set] = useState<Task>(),
    [error, report] = useState("");
  const local = reviews.edits[id];
  const [version, reload] = useState(0);
  useEffect(() => {
    let closed = false;
    api<Task>("jobs/describe/" + id)
      .then((t) => {
        if (!closed) set(t);
      })
      .catch((e) => report(e.message));
    return () => {
      closed = true;
    };
  }, [id, version, !!local]);
  if (!task)
    return error ? (
      <button onClick={() => reload((n) => n + 1)}>Retry · {error}</button>
    ) : (
      <p>Loading draft…</p>
    );
  const value = local ?? {
    ...draft(task),
    name: task.editedName ?? name ?? task.origin,
  };
  function edit(patch: Partial<ReviewEdit>) {
    reviews.change(id, {
      ...value,
      ...patch,
      key: undefined,
      error: undefined,
    });
  }
  return (
    <fieldset disabled={local?.busy}>
      <label>
        Prompt name
        <input
          value={value.name}
          maxLength={120}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </label>
      <p>Remove invented details before saving.</p>
      <label>
        Generated prompt
        <textarea
          value={value.text}
          rows={6}
          onChange={(e) => edit({ text: e.target.value })}
        />
      </label>
      {task.target !== "general" && <TextCost text={value.text} />}
      {local?.error && <p role="alert">{local.error}</p>}
      {local?.remote && (
        <details open>
          <summary>Newer server draft · {local.remote.name}</summary>
          <p>{local.remote.text}</p>
          <button onClick={() => edit({ revision: local.remote!.revision })}>
            Keep local edits against this revision
          </button>
          <button onClick={() => reviews.change(id)}>Load server draft</button>
        </details>
      )}
      {task.savedPromptId ? (
        <>
          <p>
            Already saved as {task.editedName}. {task.editedText}
          </p>
          <button onClick={() => reviews.change(id)}>
            Discard local draft
          </button>
        </>
      ) : (
        <div className="row">
          <button disabled={!local} onClick={() => void reviews.persist(id)}>
            Save draft
          </button>
          <button
            className="primary"
            onClick={() => {
              if (!local) edit({});
              void reviews.persist(id, true);
            }}
          >
            Save to prompts
          </button>
        </div>
      )}
    </fieldset>
  );
}

export function Jobs({
  jobs,
  batches,
  assets,
  navigate,
  reload,
  reviews,
}: {
  jobs: JobLists;
  batches: Batch[];
  assets: Asset[];
  navigate: (id: string) => void;
  reload: () => void;
  reviews: Reviews;
}) {
  const focus = new URLSearchParams(location.hash.split("?")[1]).get("task");
  useEffect(() => {
    if (focus)
      document
        .getElementById("job-" + focus)
        ?.scrollIntoView({ block: "center" });
  }, [focus, jobs.review.length]);
  function section(title: string, rows: JobSummary[], active = false) {
    const groups = new Map<string, JobSummary[]>();
    for (const row of rows) {
      const id = row.kind === "generate" ? row.batchId : row.id;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(row);
    }
    function line(row: JobSummary) {
      const asset =
        row.kind === "describe"
          ? assets.find((a) => a.id === row.assetId)
          : undefined;
      const retry = ["cancelled", "failed", "interrupted"].includes(row.state);
      return (
        <div className="job" key={row.id} id={"job-" + row.id}>
          <strong>
            #{row.dispatchSeq} ·{" "}
            {row.kind === "generate"
              ? "Tile " + (row.slot + 1) + " · Attempt " + (row.ordinal + 1)
              : roleName(row.target) + " · " + (asset?.name ?? row.origin)}
          </strong>
          <small>
            {row.origin} · {new Date(row.createdAt).toLocaleString()}
          </small>
          <p>
            {row.cancelRequested ? "Stopping…" : row.state}{" "}
            {row.waitReason ?? row.reason}{" "}
            {row.nextAt &&
              " · Next check " + new Date(row.nextAt).toLocaleTimeString()}
          </p>
          {active && !row.cancelRequested && (
            <Action
              path={"jobs/" + row.kind + "/" + row.id + "/cancel"}
              label="Cancel"
              reload={reload}
            />
          )}
          {row.kind === "describe" && (
            <>
              {row.reason === "stale" && (
                <a href="#/library">Request a fresh description</a>
              )}
              {retry && !row.successorId && row.reason !== "stale" && (
                <Action
                  path={"jobs/describe/" + row.id + "/retry"}
                  label="Retry"
                  reload={reload}
                />
              )}
              {((row.review === "pending" && title === "Pending review") ||
                (row.review === "saved" && !!reviews.edits[row.id])) && (
                <>
                  <img
                    loading="lazy"
                    alt={asset?.name ?? "Source"}
                    src={imageUrl(row.assetId)}
                  />
                  <Review id={row.id} reviews={reviews} name={asset?.name} />
                </>
              )}
              {row.review === "saved" && (
                <a href="#/library">Saved to prompts</a>
              )}
            </>
          )}
        </div>
      );
    }
    return (
      <section>
        <h2>
          {title} · {rows.length}
        </h2>
        {[...groups].map(([id, list]) => {
          const first = list[0];
          if (first.kind === "describe")
            return <article key={id}>{line(first)}</article>;
          const batch = batches.find((b) => b.id === id);
          return (
            <details key={id} open>
              <summary>
                Batch {id.slice(0, 8)} · {list.length} tiles
              </summary>
              <div className="row">
                <button onClick={() => navigate(id)}>View batch</button>
                {active && (
                  <Action
                    path={"batches/" + id + "/cancel"}
                    intent={list.map((row) => row.id).join("/")}
                    label="Cancel remaining"
                    reload={reload}
                  />
                )}
              </div>
              {list.map((row) => (
                <div key={row.id}>
                  {line(row)}
                  {row.kind === "generate" &&
                    batch?.slots[row.slot].attempts.at(-1)?.id === row.id &&
                    ["cancelled", "failed", "interrupted"].includes(
                      row.state,
                    ) && (
                      <Action
                        path={"batches/" + id + "/slots/" + row.slot + "/retry"}
                        intent={row.id}
                        label="Retry"
                        reload={reload}
                      />
                    )}
                </div>
              ))}
            </details>
          );
        })}
      </section>
    );
  }
  return (
    <main className="collection jobs">
      <h1 tabIndex={-1}>Jobs</h1>
      {section("Active", jobs.active, true)}
      {section("Pending review", jobs.review)}
      {section(
        "Recent",
        jobs.recent.filter(
          (row) => row.kind === "generate" || row.review !== "pending",
        ),
      )}
    </main>
  );
}
