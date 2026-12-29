import { useCallback, useEffect, useState, useRef } from "react";
import {
  roleName,
  canRetryState,
  type SavedPrompt,
  type JobSummary,
  JobDetail,
  type ReviewEdit,
  type Asset,
  type Batch,
} from "@genny/contracts";
import { recentJobs } from "./useStudioData.js";
import { api, ApiError } from "./api.js";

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
  success,
  label,
  reload,
}: {
  path: string;
  intent?: string;
  success?: (result: JobSummary) => void;
  label: string;
  reload: (response?: unknown) => void;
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
          let result;
          try {
            result = await api(path, {}, key);
            success?.(JobDetail.parse(result));
            if (pendingKeys.get(path)?.key === key) pendingKeys.delete(path);
          } catch (e) {
            report((e as Error).message);
          } finally {
            setBusy(false);
            reload(result);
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
  conflict?: boolean;
};
type Task = Extract<JobDetail, { kind: "describe" }>;
function draft(task: Task): ReviewEdit {
  return {
    revision: task.revision,
    name: task.editedName ?? task.origin,
    text: task.editedText ?? task.generatedText ?? "",
  };
}
export function useReviews(saved: (prompt: SavedPrompt) => void) {
  const [, render] = useState(0);
  const tasks = useRef<Record<string, Task>>({});
  const remember = useCallback((task: Task) => {
    const current = tasks.current[task.id];
    if (!current || task.revision > current.revision) {
      tasks.current[task.id] = task;
      render((n) => n + 1);
    }
  }, []);
  const edits = useRef<Record<string, Edit>>({});

  function change(id: string, edit?: Edit) {
    if (edit) edits.current[id] = edit;
    else delete edits.current[id];
    render((i) => i + 1);
  }
  async function persist(
    id: string,
    save = false,
  ): Promise<SavedPrompt | undefined> {
    const local = edits.current[id];
    if (!local || local.busy || local.conflict || (local.key && !save)) return;
    const { revision, text, name } = local;
    const key = save ? (local.key ?? crypto.randomUUID()) : undefined;
    const path = "jobs/describe/" + id;
    change(id, { ...local, key, busy: true, error: undefined });
    try {
      if (save) {
        const prompt = await api<SavedPrompt>(
          path + "/review/save",
          { revision, text, name },
          key,
        );
        const task = tasks.current[id];
        tasks.current[id] = {
          ...task,
          review: "saved",
          savedPromptId: prompt.id,
          editedText: prompt.text,
          editedName: prompt.name,
        };
        change(id);
        saved(prompt);
        return prompt;
      } else
        remember(
          await api<Task>(
            path + "/review",
            { revision, text, name },
            undefined,
            "PATCH",
          ),
        );
      change(id);
    } catch (e) {
      const error = (e as Error).message;
      change(id, {
        ...local,
        key: e instanceof ApiError && e.status < 500 ? undefined : key,
        busy: false,
        error,
      });
      if (e instanceof ApiError && e.status === 409) {
        const remote = await api<Task>(path).catch(() => undefined);
        if (remote) {
          remember(remote);
          if (
            (remote.revision > local.revision || remote.savedPromptId) &&
            edits.current[id]?.revision === local.revision
          )
            change(id, { ...edits.current[id], conflict: true });
        }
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
  return {
    edits: edits.current,
    change,
    persist,
    tasks: tasks.current,
    remember,
  };
}
export type Reviews = ReturnType<typeof useReviews>;
export function Review({
  id,
  reviews,
  name,
  apply,
  blocked,
}: {
  id: string;
  reviews: Reviews;
  name?: string;
  blocked: boolean;
  apply: (text: string, prompt?: SavedPrompt) => void;
}) {
  const { remember } = reviews;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const task = reviews.tasks[id];
  const [error, report] = useState("");
  const local = reviews.edits[id];
  const [version, reload] = useState(0);
  useEffect(() => {
    let closed = false;
    api<Task>("jobs/describe/" + id)
      .then((t) => {
        if (!closed) remember(t);
      })
      .catch((e) => report(e.message));
    return () => {
      closed = true;
    };
  }, [id, version, remember]);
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
      conflict: patch.revision === undefined ? local?.conflict : false,
      key: undefined,
      error: undefined,
    });
  }
  return (
    <fieldset disabled={local?.busy}>
      <label>
        Prompt name
        <input
          readOnly={!!local?.key || !!task.savedPromptId}
          value={value.name}
          maxLength={120}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </label>
      <p>Remove invented details before saving.</p>
      <label>
        Generated prompt
        <textarea
          readOnly={!!local?.key || !!task.savedPromptId}
          value={value.text}
          rows={6}
          onChange={(e) => edit({ text: e.target.value })}
        />
      </label>
      {task.target !== "general" && <TextCost text={value.text} />}
      <div className="row">
        <button
          onClick={() =>
            navigator.clipboard
              .writeText(value.text)
              .catch(() => report("Copy failed. Select the text to copy."))
          }
        >
          Copy
        </button>
        {(!task.savedPromptId || local?.key) && (
          <button
            className="primary"
            disabled={
              blocked ||
              !!local?.conflict ||
              !value.text.trim() ||
              value.text.length > 2048
            }
            onClick={async () => {
              if (task.target === "general") {
                apply(value.text);
                return;
              }
              if (!local) edit({});
              const saved = await reviews.persist(id, true);
              if (saved && mounted.current) apply(value.text, saved);
            }}
          >
            Use in Create
          </button>
        )}
      </div>
      <small>
        {roleName(task.target)} ·{" "}
        {task.target === "general"
          ? "Copies text only"
          : "Saves to prompts first"}
      </small>
      {value.text.length > 2048 && (
        <p role="alert">Shorten the description to 2048 characters.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {local?.error && <p role="alert">{local.error}</p>}
      {local?.conflict && !task.savedPromptId && (
        <details open>
          <summary>Newer server draft · {task.editedName}</summary>
          <p>{task.editedText}</p>
          <button onClick={() => edit({ revision: task.revision })}>
            Keep local edits against this revision
          </button>
          <button onClick={() => reviews.change(id)}>Load server draft</button>
        </details>
      )}
      {task.savedPromptId && !local?.key ? (
        <>
          <p>
            Already saved as {task.editedName}. {task.editedText}
          </p>
          {local && (
            <button onClick={() => reviews.change(id)}>
              Discard local draft
            </button>
          )}
        </>
      ) : (
        <div className="row">
          <button
            disabled={!local || !!local.key || !!local.conflict}
            onClick={() => void reviews.persist(id)}
          >
            Save draft
          </button>
          <button
            disabled={!!local?.conflict}
            onClick={() => {
              if (!local) edit({});
              void reviews.persist(id, true);
            }}
          >
            {local?.key ? "Retry save" : "Save to prompts"}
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
  showLibrary,
  reload,
  describe,
}: {
  jobs: JobLists & { cursor?: number };
  batches: Batch[];
  assets: Asset[];
  showLibrary: () => void;
  navigate: (id: string, index?: number) => void;
  reload: (response?: unknown) => void;
  describe: (job: Extract<JobSummary, { kind: "describe" }>) => void;
}) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Refresh the visible history together. Saving a review or retrying a
  // description changes the original row without changing its dispatch order.
  const [pages, setPages] = useState(0);
  const [older, showOlder] = useState<Awaited<ReturnType<typeof recentJobs>>>();
  const [loading, setLoading] = useState(false),
    [error, report] = useState("");
  const cursor = older ? older.cursor : jobs.cursor;
  useEffect(() => {
    if (!pages) return;
    let closed = false;
    async function reconcile() {
      const items: JobSummary[] = [];
      let cursor = jobs.cursor;
      for (let i = 0; i < pages && cursor; i++) {
        const page = await recentJobs(cursor);
        if (closed) return;
        items.push(...page.items);
        cursor = page.cursor;
      }
      showOlder({ items, cursor });
      report("");
    }
    setLoading(true);
    void reconcile()
      .catch((e) => {
        if (!closed) report(e.message);
      })
      .finally(() => {
        if (!closed) setLoading(false);
      });
    return () => {
      closed = true;
    };
  }, [pages, jobs]);
  const recent = [
    ...new Map(
      [...(older?.items ?? []), ...jobs.recent].map((j) => [j.id, j]),
    ).values(),
  ].sort((a, b) => b.dispatchSeq - a.dispatchSeq);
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
          {row.kind === "generate" && (
            <button onClick={() => navigate(row.batchId, row.slot)}>
              View tile
            </button>
          )}
          {active && !row.cancelRequested && (
            <Action
              path={"jobs/" + row.kind + "/" + row.id + "/cancel"}
              label="Cancel"
              reload={reload}
            />
          )}
          {row.kind === "describe" && (
            <>
              <button onClick={() => describe(row)}>
                {row.successorId
                  ? "View retry"
                  : row.review === "pending"
                    ? "Review"
                    : "View description"}
              </button>
              {row.retryable && (
                <Action
                  path={"jobs/describe/" + row.id + "/retry"}
                  label="Retry"
                  reload={reload}
                  success={(job) => {
                    if (mounted.current && job.kind === "describe")
                      describe(job);
                  }}
                />
              )}
              {row.review === "saved" && (
                <a href="#/library" onClick={showLibrary}>
                  Saved to prompts
                </a>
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
                    intent={
                      batch
                        ? batchIntent(batch)
                        : list.map((row) => row.id).join("/")
                    }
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
                    canRetryState(row.state) && (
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
    <>
      {section("Active", jobs.active, true)}
      {section("Pending review", jobs.review)}
      {section(
        "Recent",
        recent.filter(
          (row) => row.kind === "generate" || row.review !== "pending",
        ),
      )}
      {cursor && (
        <button disabled={loading} onClick={() => setPages((n) => n + 1)}>
          Load more recent jobs
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
