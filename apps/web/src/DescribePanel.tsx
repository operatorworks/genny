import { Timeline } from "./RecentRail.js";
import { useEffect, useRef, useState } from "react";
import {
  type Asset,
  type JobSummary,
  type PromptRole,
  type SavedPrompt,
  roleName,
} from "@genny/contracts";
import { api, ApiError } from "./api.js";
import {
  Action,
  Review,
  type Reviews,
  type ReviewActions,
  type Task,
  type JobLists,
} from "./Jobs.js";
import { PromptRoleOptions } from "./PromptRoleOptions.js";
type Description = Extract<JobSummary, { kind: "describe" }>;
type Choice = { assetId: string; role: PromptRole; task?: Description };

export function useDescription(
  active: boolean,
  reload: () => void,
  uploaded: (asset: Asset) => void,
  refresh: () => Promise<void>,
  fixed?: "style",
) {
  const [vision, ready] = useState<"checking" | "failed" | boolean>("checking");
  const [choice, set] = useState<Choice>({
    assetId: "",
    role: fixed ?? "general",
  });
  const [uncertain, warn] = useState("");
  const [failedRefresh, notify] = useState<string>();
  const [busy, working] = useState(false);
  const [error, report] = useState("");
  const keys = useRef(new Map<string, string>());
  const latestUpload = useRef(0);
  const version = useRef(0),
    checks = useRef(0);
  function check() {
    const id = ++checks.current;
    ready("checking");
    void api<{ available: boolean }>("vision")
      .then((v) => {
        if (id === checks.current)
          ready(typeof v.available === "boolean" ? v.available : "failed");
      })
      .catch(() => {
        if (id === checks.current) ready("failed");
      });
  }
  useEffect(() => {
    if (active) check();
  }, [active]);
  function choose(next: Choice) {
    if (
      (next.role === "style") !== !!fixed ||
      (next.task &&
        (next.task.target !== next.role || next.task.assetId !== next.assetId))
    )
      return;
    version.current++;
    notify(undefined);
    set(next);
    report("");
    working(false);
  }
  async function run(action: () => Promise<Choice>) {
    const id = ++version.current;
    working(true);
    report("");
    try {
      const next = await action();
      if (version.current === id) choose(next);
    } catch (e) {
      if (version.current === id) report((e as Error).message);
    } finally {
      if (version.current === id) working(false);
    }
  }
  function upload(file: File) {
    if (
      uncertain &&
      !confirm(
        "The last upload may still complete. Upload a possible duplicate?",
      )
    )
      return;
    const attempt = ++latestUpload.current;

    choose({ assetId: "", role: choice.role });
    return run(async () => {
      const form = new FormData();
      form.set("file", file);
      form.set("role", "prompt-reference");
      form.set("name", file.name.slice(0, 120));
      const asset = await api<Asset>("assets", form).catch((e) => {
        if (
          attempt === latestUpload.current &&
          !(e instanceof ApiError && e.status < 500)
        ) {
          warn(file.name);
          void refresh().catch(() => {});
        }
        throw e;
      });
      if (attempt === latestUpload.current) warn("");
      uploaded(asset);
      void refresh().catch(() => {
        if (attempt === latestUpload.current) notify(asset.id);
      });
      return { assetId: asset.id, role: choice.role };
    });
  }
  const intent = choice.assetId + "/" + choice.role;
  function describe() {
    return run(async () => {
      const key = keys.current.get(intent) ?? crypto.randomUUID();
      keys.current.set(intent, key);
      const task = await api<Description>(
        "assets/" + choice.assetId + "/describe",
        { role: choice.role },
        key,
      ).catch((error) => {
        if (error instanceof ApiError && error.status < 500)
          keys.current.delete(intent);
        throw error;
      });
      keys.current.delete(intent);
      reload();
      return { ...choice, task };
    });
  }
  function follow(task: Description) {
    if ((task.target === "style") !== !!fixed) return;
    if (task.successorId) {
      choose({ assetId: task.assetId, role: task.target, task });
      return run(async () => {
        const next = await api<Description>(
          "jobs/describe/" + task.successorId,
        );
        if (
          next.id !== task.successorId ||
          next.target !== task.target ||
          next.assetId !== task.assetId
        )
          throw Error("Retry does not match this source.");
        return { assetId: next.assetId, role: next.target, task: next };
      });
    }
    choose({ assetId: task.assetId, role: task.target, task });
  }
  // A successor event can remove the retry button before the POST resolves.
  // Only a different selection or a new request supersedes this choice.
  const selected = version.current;
  return {
    followRetry(next: JobSummary) {
      if (version.current === selected && next.kind === "describe")
        follow(next);
    },
    uncertain,
    notice:
      failedRefresh === choice.assetId
        ? "Upload saved. Library refresh failed."
        : undefined,
    refresh: async () => {
      await refresh();
      notify(undefined);
    },
    vision,
    check,
    choice,
    choose,
    busy,
    error,
    upload,
    describe,
    follow,
    retrying: keys.current.has(intent),
  };
}
export type DescriptionProps = {
  state: ReturnType<typeof useDescription>;
  assets: Asset[];
  jobs: JobLists;
  reviews: Reviews;
  reload: () => void;
  blocked: boolean;
  prompts: SavedPrompt[];
};
export function DescribePanel(
  props: DescriptionProps & {
    apply: (text: string, prompt?: SavedPrompt) => void;
  },
) {
  const { jobs, assets } = props;
  const pending = jobs.review.filter(
    (j): j is Description => j.kind === "describe" && j.target !== "style",
  );
  return (
    <>
      <DescriptionWorkspace {...props} />
      <section className="recent">
        <h2>Pending review</h2>
        <Timeline controls={pending.length > 1}>
          {pending.map((j) => (
            <button key={j.id} onClick={() => props.state.follow(j)}>
              {assets.find((a) => a.id === j.assetId)?.name ?? j.origin} ·{" "}
              {roleName(j.target)}
            </button>
          ))}
        </Timeline>
      </section>
    </>
  );
}
export function DescriptionWorkspace({
  state,
  assets,
  jobs,
  reviews,
  reload,
  blocked,
  prompts,
  ...actions
}: DescriptionProps & ReviewActions) {
  const { apply, styleActions } = actions;
  const { choice, choose, vision, busy, check } = state;
  const photos = assets.filter(
    (a) => a.role === "prompt-reference" && !a.archived,
  );
  const photo = photos.find((a) => a.id === choice.assetId);
  const row = [...jobs.review, ...jobs.recent, ...jobs.active].find(
    (j) => j.id === choice.task?.id,
  );
  // Active work can finish outside the first page of recent jobs.
  const { remember, tasks } = reviews;
  const taskId = choice.task?.id;
  useEffect(() => {
    if (!taskId || row) return;
    let closed = false;
    void api<Task>("jobs/describe/" + taskId)
      .then((next) => {
        if (!closed) remember(next);
      })
      .catch(() => {
        /* The next job reconciliation retries the lookup. */
      });
    return () => {
      closed = true;
    };
  }, [taskId, row, jobs, remember]);
  const candidate =
    row?.kind === "describe" ? row : (taskId && tasks[taskId]) || choice.task;
  const job =
    candidate?.assetId === choice.assetId &&
    candidate.target === choice.role &&
    candidate.id === taskId
      ? candidate
      : undefined;
  const saved = prompts.find(
    (p) => p.id === reviews.tasks[job?.id ?? ""]?.savedPromptId,
  );
  const source = (
    <aside>
      <header>
        <h2>Source photo</h2>
      </header>
      {styleActions && (
        <p>
          The source stays in your library. Check the technique and remove any
          subject details before applying.
        </p>
      )}
      <fieldset disabled={busy}>
        <label className="drop">
          {photo ? (
            <>
              <img src={photo.imageUrl} alt={photo.name} />
              Replace photo
            </>
          ) : styleActions ? (
            "Upload image"
          ) : (
            "Upload a photo"
          )}
          <input
            aria-label={styleActions ? "Upload image" : "Upload a photo"}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void state.upload(file);
              e.target.value = "";
            }}
          />
        </label>
        <label>
          Prompt reference
          <select
            value={choice.assetId}
            onChange={(e) =>
              choose({ assetId: e.target.value, role: choice.role })
            }
          >
            <option value="">Choose a photo…</option>
            {photos.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {choice.assetId && !photo && (
          <p role="alert">
            Photo unavailable.{" "}
            <button onClick={() => void state.refresh().catch(() => {})}>
              Refresh library
            </button>
          </p>
        )}
        {state.uncertain && (
          <>
            <p role="alert">
              Upload unconfirmed for {state.uncertain}. Check thumbnails before
              uploading again.
            </p>
            <button onClick={() => void state.refresh().catch(() => {})}>
              Refresh library
            </button>
            <div className="row">
              {photos.map((a) => (
                <button
                  key={a.id}
                  onClick={() => choose({ assetId: a.id, role: choice.role })}
                >
                  <img width="64" src={a.imageUrl} alt={a.name} />
                  {a.name}
                </button>
              ))}
            </div>
          </>
        )}
        {!styleActions && (
          <label>
            Describe as
            <select
              value={choice.role}
              onChange={(e) =>
                choose({
                  assetId: choice.assetId,
                  role: e.target.value as PromptRole,
                })
              }
            >
              <PromptRoleOptions />
            </select>
          </label>
        )}
        <button
          className={job?.state === "succeeded" ? undefined : "primary"}
          disabled={!photo || (!state.retrying && vision !== true)}
          onClick={state.describe}
        >
          {busy
            ? "Working…"
            : state.retrying
              ? "Retry description request"
              : styleActions
                ? "Extract style"
                : "Describe"}
        </button>
      </fieldset>
      <small>Huihui Qwen3-VL-4B abliterated · Text only</small>
      {vision !== true && (
        <p role="status">
          {vision === "checking"
            ? "Checking vision…"
            : vision === false
              ? "Vision unavailable."
              : "Vision check failed."}{" "}
          <button onClick={check}>Check again</button>
        </p>
      )}
      {state.notice && <p role="status">{state.notice}</p>}
      {state.retrying && !busy && (
        <p>Check again or look in Activity after reconnecting.</p>
      )}
      {state.error && <p role="alert">{state.error}</p>}
    </aside>
  );
  const result = (
    <section className="review">
      <h2>{job ? roleName(job.target) + " description" : "Review"}</h2>
      {!job ? (
        <p>
          Choose a photo to turn it into editable text. The photo stays out of
          your generation.
        </p>
      ) : (
        <>
          <p
            role="status"
            className={job.state === "succeeded" ? "ready" : undefined}
          >
            {job.cancelRequested
              ? "Stopping…"
              : job.state === "succeeded"
                ? "Ready for review"
                : job.state}{" "}
            {job.waitReason ?? job.reason}
          </p>
          {jobs.active.some((j) => j.id === job.id) && !job.cancelRequested && (
            <Action
              path={"jobs/describe/" + job.id + "/cancel"}
              label="Cancel"
              reload={reload}
            />
          )}
          {job.successorId ? (
            <button onClick={() => state.follow(job)}>View retry</button>
          ) : (
            job.retryable && (
              <Action
                key={job.id}
                path={"jobs/describe/" + job.id + "/retry"}
                label="Retry"
                reload={reload}
                success={state.followRetry}
              />
            )
          )}
          {job.state === "succeeded" && (
            <Review
              key={job.id}
              id={job.id}
              name={assets.find((a) => a.id === choice.assetId)?.name}
              reviews={reviews}
              blocked={blocked}
              {...actions}
              assetId={choice.assetId}
            />
          )}
          {apply && saved && !reviews.edits[job.id] && (
            <button
              disabled={blocked || saved.archived}
              onClick={() => apply(saved.text, saved)}
            >
              Use in Create
            </button>
          )}
        </>
      )}
    </section>
  );
  return styleActions ? (
    <div className="style-source">
      {source}
      {result}
    </div>
  ) : (
    <>
      {source}
      {result}
    </>
  );
}
