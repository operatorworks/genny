import { useCallback, useEffect, useState, useRef } from "react";
import {
  roleName,
  StyleSelection,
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
export function cancelBatch(
  id: string,
  batch?: Batch,
  fallback: JobSummary[] = [],
) {
  const attempts = batch
    ? batch.slots.map((slot) => slot.attempts.at(-1)!.id)
    : fallback.map((row) => row.id);
  return {
    path: "batches/" + id + "/cancel",
    intent: attempts.join("/"),
    label: "Cancel remaining",
  };
}
export function retrySlot(batch: Batch, index: number, attemptId?: string) {
  const last = batch.slots[index].attempts.at(-1)!;
  if (!canRetryState(last.state) || (attemptId && last.id !== attemptId))
    return;
  return {
    path: "batches/" + batch.id + "/slots/" + index + "/retry",
    intent: last.id,
    label: "Retry",
  };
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
  busy?: boolean;
  key?: string;
  conflict?: boolean;
};
export type Task = Extract<JobDetail, { kind: "describe" }>;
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
    if (
      !current ||
      task.revision > current.revision ||
      (task.revision === current.revision &&
        task.successorId &&
        !current.successorId)
    ) {
      tasks.current[task.id] = task;
      render((n) => n + 1);
    }
  }, []);
  const errors = useRef<Record<string, string>>({});
  const edits = useRef<Record<string, Edit>>({});

  function change(id: string, edit?: Edit, error?: string) {
    if (error) errors.current[id] = error;
    else delete errors.current[id];
    if (edit) edits.current[id] = edit;
    else delete edits.current[id];
    render((i) => i + 1);
  }
  async function persist(
    id: string,
    save = false,
    initial?: ReviewEdit,
  ): Promise<SavedPrompt | undefined> {
    const pending = edits.current[id];
    const local: Edit | undefined = pending ?? initial;
    if (!local || local.busy || local.conflict || (local.key && !save)) return;
    const current = tasks.current[id];
    const style = current.target === "style";
    const parsed = StyleSelection.safeParse({
      name: local.name,
      text: local.text,
    });
    if (style && !parsed.success) return;
    const { revision } = local;
    const { text, name } = style && parsed.success ? parsed.data : local;
    const key = save ? (local.key ?? crypto.randomUUID()) : undefined;
    const path = "jobs/describe/" + id;
    change(id, { ...local, key, busy: true });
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
          revision: revision + 1,
          review: "saved",
          savedPromptId: prompt.id,
          // A replay returns the current library record. The review itself
          // acknowledged the submitted wording, even if that record changed.
          editedText: text.trim(),
          editedName: name.trim(),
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
      // Do not let an older comparison race a new save with the same revision.
      const ambiguous = !(e instanceof ApiError) || e.status >= 500;
      const compare =
        (e instanceof ApiError && e.status === 409) ||
        (style && !save && ambiguous);
      const detail = compare
        ? await api<Task>(path).catch(() => undefined)
        : undefined;
      const remote =
        detail?.id === id &&
        detail.assetId === current.assetId &&
        detail.target === current.target
          ? detail
          : undefined;
      if (remote) remember(remote);
      const latest = tasks.current[id];
      if (
        style &&
        !save &&
        remote &&
        latest.revision === remote.revision &&
        remote.revision === revision + 1 &&
        remote.editedName === name &&
        remote.editedText === text &&
        !remote.savedPromptId
      ) {
        change(id);
        return;
      }
      const archived = e instanceof ApiError && e.code === "archived";
      const conflict =
        !!remote && (remote.revision > revision || !!remote.savedPromptId);
      const error =
        style && save && archived
          ? "The source was archived. Copy to Custom and Save as new without the source link."
          : (e as Error).message;
      // A rejected library save doesn't turn an acknowledged review into a local edit.
      const clean =
        !pending &&
        !ambiguous &&
        !conflict &&
        (!compare || archived || !!remote);
      change(
        id,
        clean
          ? undefined
          : {
              ...local,
              key: ambiguous ? key : undefined,
              busy: false,
              conflict,
            },
        error,
      );
    }
  }
  useEffect(() => {
    function leave() {
      for (const id of Object.keys(edits.current))
        if (tasks.current[id]?.target !== "style" && !errors.current[id])
          void persist(id);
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
    errors: errors.current,
    edits: edits.current,
    change,
    persist,
    tasks: tasks.current,
    remember,
  };
}
export type Reviews = ReturnType<typeof useReviews>;
export type ReviewActions =
  | {
      apply: (text: string, prompt?: SavedPrompt) => void;
      styleActions?: never;
    }
  | {
      apply?: never;
      styleActions: {
        apply: (value: StyleSelection) => void;
        customize: (value: StyleSelection) => void;
      };
    };
export function Review({
  id,
  reviews,
  name,
  apply,
  styleActions,
  assetId,
  blocked,
}: {
  id: string;
  reviews: Reviews;
  name?: string;
  blocked: boolean;
  assetId: string;
} & ReviewActions) {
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
  if (!task || task.state !== "succeeded")
    return error ? (
      <button onClick={() => reload((n) => n + 1)}>Retry · {error}</button>
    ) : (
      <p>Loading draft…</p>
    );
  const value = local ?? {
    ...draft(task),
    name: task.editedName ?? name ?? task.origin,
  };
  const parsed = StyleSelection.safeParse({
    name: value.name,
    text: value.text,
  });
  const invalid = !!styleActions && !parsed.success;
  if (
    task.assetId !== assetId ||
    task.id !== id ||
    (task.target === "style") !== !!styleActions
  )
    return <p>Choose the source again.</p>;
  function edit(patch: Partial<ReviewEdit>) {
    reviews.change(id, {
      ...value,
      ...patch,
      conflict: patch.revision === undefined ? local?.conflict : false,
      key: undefined,
    });
  }
  return (
    <fieldset disabled={local?.busy}>
      <label>
        {styleActions ? "Style name" : "Prompt name"}
        <input
          readOnly={!!local?.key || !!task.savedPromptId}
          value={value.name}
          maxLength={120}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </label>
      <p>Remove invented details before saving.</p>
      <label>
        {styleActions ? "Style description" : "Generated prompt"}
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
        {styleActions && (
          <>
            <button
              className="primary"
              disabled={blocked || !!local || invalid}
              onClick={() => {
                if (
                  !blocked &&
                  !reviews.edits[id] &&
                  reviews.tasks[id] === task &&
                  parsed.success
                )
                  styleActions.apply(parsed.data);
              }}
            >
              Apply style
            </button>
            <button onClick={() => styleActions.customize(value)}>
              Copy to Custom
            </button>
          </>
        )}
        {apply && (!task.savedPromptId || local?.key) && (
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
              const saved = await reviews.persist(id, true, value);
              if (saved && mounted.current) apply(value.text, saved);
            }}
          >
            Use in Create
          </button>
        )}
      </div>
      {styleActions ? (
        <small>
          {local
            ? "Unsaved edits stay in this tab only. Save review before leaving."
            : task.savedPromptId
              ? "Saved to My styles."
              : "This review stays in Activity until saved to My styles."}
        </small>
      ) : (
        <small>
          {roleName(task.target)} ·{" "}
          {task.target === "general"
            ? "Copies text only"
            : "Saves to prompts first"}
        </small>
      )}
      {invalid && <p role="alert">Enter a valid style name and description.</p>}
      {value.text.length > 2048 && (
        <p role="alert">Shorten the description to 2048 characters.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {reviews.errors[id] && <p role="alert">{reviews.errors[id]}</p>}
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
            disabled={invalid || !local || !!local.key || !!local.conflict}
            onClick={() => void reviews.persist(id)}
          >
            {styleActions ? "Save review" : "Save draft"}
          </button>
          <button
            disabled={invalid || !!local?.conflict}
            onClick={() => {
              void reviews.persist(id, true, value);
            }}
          >
            {local?.key && !local.busy
              ? "Retry save"
              : styleActions
                ? "Save to My styles"
                : "Save to prompts"}
          </button>
        </div>
      )}
    </fieldset>
  );
}

export function Jobs({
  onSavedLink,
  jobs,
  batches,
  assets,
  navigate,
  showStyles,
  reload,
  describe,
}: {
  jobs: JobLists & { cursor?: number };
  batches: Batch[];
  assets: Asset[];
  onSavedLink: () => void;
  showStyles: () => void;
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
              {row.review === "saved" && row.target === "style" && (
                <button onClick={showStyles}>Saved to My styles</button>
              )}
              {row.review === "saved" && row.target !== "style" && (
                <a href="#/library?tab=descriptions" onClick={onSavedLink}>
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
                  <Action {...cancelBatch(id, batch, list)} reload={reload} />
                )}
              </div>
              {list.map((row) => {
                const retry =
                  batch &&
                  row.kind === "generate" &&
                  retrySlot(batch, row.slot, row.id);
                return (
                  <div key={row.id}>
                    {line(row)}
                    {retry && <Action {...retry} reload={reload} />}
                  </div>
                );
              })}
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
