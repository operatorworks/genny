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
import { Action, Review, type Reviews, type JobLists } from "./Jobs.js";
import { PromptRoleOptions } from "./PromptReference.js";
type Description = Extract<JobSummary, { kind: "describe" }>;
type Choice = { assetId: string; role: PromptRole; task?: Description };

export function useDescription(
  active: boolean,
  reload: () => void,
  uploaded: (asset: Asset) => void,
) {
  const [vision, ready] = useState<"checking" | "failed" | boolean>("checking");
  const [choice, set] = useState<Choice>({ assetId: "", role: "general" });
  const [busy, working] = useState(false);
  const [error, report] = useState("");
  const keys = useRef(new Map<string, string>());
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
    version.current++;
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
    return run(async () => {
      const form = new FormData();
      form.set("file", file);
      form.set("role", "prompt-reference");
      form.set("name", file.name.slice(0, 120));
      const asset = await api<Asset>("assets", form);
      uploaded(asset);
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
    if (task.successorId)
      return run(async () => {
        const next = await api<Description>(
          "jobs/describe/" + task.successorId,
        );
        return { assetId: next.assetId, role: next.target, task: next };
      });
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
export function DescribePanel({
  state,
  assets,
  jobs,
  reviews,
  reload,
  apply,
  blocked,
  prompts,
}: {
  state: ReturnType<typeof useDescription>;
  assets: Asset[];
  jobs: JobLists;
  reviews: Reviews;
  reload: () => void;
  apply: (text: string, prompt?: SavedPrompt) => void;
  blocked: boolean;
  prompts: SavedPrompt[];
}) {
  const { choice, choose, vision, busy, check } = state;
  const photos = assets.filter(
    (a) => a.role === "prompt-reference" && !a.archived,
  );
  const photo = photos.find((a) => a.id === choice.assetId);
  const row = [...jobs.review, ...jobs.recent, ...jobs.active].find(
    (j) => j.id === choice.task?.id,
  );
  // Active work can finish outside the first page of recent jobs.
  const [detail, setDetail] = useState<Description>();
  const taskId = choice.task?.id;
  useEffect(() => {
    if (!taskId || row) return;
    let closed = false;
    void api<Description>("jobs/describe/" + taskId)
      .then((next) => {
        if (!closed) setDetail(next);
      })
      .catch(() => {
        /* The next job reconciliation retries the lookup. */
      });
    return () => {
      closed = true;
    };
  }, [taskId, row, jobs]);
  const job =
    row?.kind === "describe"
      ? row
      : detail?.id === taskId
        ? detail
        : choice.task;
  const saved = prompts.find(
    (p) => p.id === reviews.tasks[job?.id ?? ""]?.savedPromptId,
  );
  return (
    <>
      <aside>
        <header>
          <h2>Source photo</h2>
        </header>
        <fieldset disabled={busy}>
          <label className="drop">
            {photo ? (
              <>
                <img src={photo.imageUrl} alt={photo.name} />
                Replace photo
              </>
            ) : (
              "Upload a photo"
            )}
            <input
              aria-label="Upload a photo"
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
          <button
            className={job?.state === "succeeded" ? undefined : "primary"}
            disabled={!photo || (!state.retrying && vision !== true)}
            onClick={state.describe}
          >
            {busy
              ? "Working…"
              : state.retrying
                ? "Retry description request"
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
        {state.error && <p role="alert">{state.error}</p>}
      </aside>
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
            {jobs.active.some((j) => j.id === job.id) &&
              !job.cancelRequested && (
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
                name={photo?.name}
                reviews={reviews}
                blocked={blocked}
                apply={apply}
              />
            )}
            {saved && !reviews.edits[job.id] && (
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
      <section className="recent">
        <h2>Pending review</h2>
        <Timeline controls={jobs.review.length > 1}>
          {jobs.review.map(
            (j) =>
              j.kind === "describe" && (
                <button key={j.id} onClick={() => state.follow(j)}>
                  {assets.find((a) => a.id === j.assetId)?.name ?? j.origin} ·{" "}
                  {roleName(j.target)}
                </button>
              ),
          )}
        </Timeline>
      </section>
    </>
  );
}
