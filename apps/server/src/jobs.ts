import { randomUUID } from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import {
  JobDetail,
  JobSummary,
  type JobState,
  type JobKind,
  type JobView,
  type Page,
  type PromptRole,
  type ReviewEdit,
  type StudioEvent,
} from "@genny/contracts";
import { Problem, digest } from "./common.js";
import type { Store } from "./store.js";
import type { Profiles } from "./inference/profiles.js";
import type { memoryGuard } from "./inference/memory.js";

const conflict = (message: string) => new Problem(409, "conflict", message);
const missing = () => new Problem(404, "missing", "Job does not exist.");
const filters = {
  active: "state IN ('queued','dispatching','running')",
  recent: "state NOT IN ('queued','dispatching','running')",
  review: "kind='describe' AND state='succeeded' AND saved_prompt_id IS NULL",
};
export type JobRow = {
  id: string;
  kind: JobKind;
  dispatch_seq: number;
  state: JobState;
  cancel_requested: number;
  created_at: number;
  next_at: number;
  reason: string | null;
  batch: string;
  idx: number;
  ordinal: number;
  asset_id: string;
  target: PromptRole;
  saved_prompt_id: string | null;
  successor_id: string | null;
  extractor_revision: string | null;
  origin: string;
  model: string;
  image_count: number;
};

export const table = (job: JobRow) =>
  job.kind === "generate" ? "attempts" : "library_tasks";
type Head = { job: JobRow; wait?: string };

export class Jobs {
  protected stopped = false;
  protected controller?: {
    id: string;
    kind: JobKind;
    cancellation: AbortController;
  };
  constructor(
    readonly store: Store,
    readonly profiles: Profiles,
    protected notify: (event: StudioEvent) => void,
    protected fatal: () => void,
    protected timeout = 900000,
    protected memory?: ReturnType<typeof memoryGuard>,
  ) {}
  get db() {
    return this.store.db;
  }
  protected changed(batchId: string) {
    const { revision } = this.db
      .prepare(
        "UPDATE batches SET revision=revision+1 WHERE id=? RETURNING revision",
      )
      .get(batchId)!;
    return { batchId, revision: Number(revision) };
  }
  protected invalidate(row: JobRow): StudioEvent {
    if (row.kind === "generate") return this.changed(row.batch);
    const { revision } = this.db
      .prepare(
        "UPDATE library_tasks SET revision=revision+1, updated_at=? WHERE id=? RETURNING revision",
      )
      .get(Date.now(), row.id)!;
    return { taskId: row.id, revision: Number(revision) };
  }
  protected rows(where: string, ...params: SQLInputValue[]) {
    return this.db
      .prepare("SELECT * FROM jobs WHERE " + where)
      .all(...params) as JobRow[];
  }
  protected lookup(kind: JobKind, id: string) {
    const row = this.rows("kind=? AND id=?", kind, id)[0];
    if (!row) throw missing();
    return row;
  }
  protected paused(model: string) {
    return (
      this.stopped ||
      this.profiles.paused(model) ||
      !!this.db
        .prepare("SELECT 1 FROM pauses WHERE model=? AND until_time>?")
        .get(model, Date.now())
    );
  }
  protected admitted(job: JobRow) {
    if (!this.memory) return true;
    return job.kind === "describe"
      ? this.memory.admit(0, true)
      : this.memory.admit(job.image_count);
  }
  protected head(): Head | undefined {
    const running = this.rows(
      "state IN ('dispatching','running') ORDER BY dispatch_seq LIMIT 1",
    )[0];
    if (running) return { job: running, wait: "running" };
    const candidates = this.db
      .prepare(
        "SELECT * FROM jobs WHERE state='queued' AND next_at<=? ORDER BY dispatch_seq",
      )
      .iterate(Date.now());
    // A memory-blocked head stays ahead of every lighter request.
    const paused = new Set<string>();
    for (const candidate of candidates) {
      const job = candidate as JobRow;
      if (paused.has(job.model)) continue;
      if (this.paused(job.model)) {
        paused.add(job.model);
        continue;
      }
      return { job, wait: !this.admitted(job) ? "memory" : undefined };
    }
  }
  private summary(row: JobRow, head?: Head): JobSummary {
    const queued = row.state === "queued";
    const delayed = queued && row.next_at > Date.now();
    let waitReason;
    if (queued) {
      if (delayed) waitReason = row.reason ?? "backoff";
      else if (this.paused(row.model)) waitReason = "paused";
      else if (head)
        waitReason =
          head.job.id === row.id ? head.wait : "Waiting for " + head.job.id;
    }
    const common = {
      id: row.id,
      state: row.state,
      cancelRequested: !!row.cancel_requested,
      createdAt: new Date(row.created_at).toISOString(),
      dispatchSeq: row.dispatch_seq,
      origin: row.origin,
      waitReason,
      nextAt: delayed ? new Date(row.next_at).toISOString() : undefined,
      reason: queued ? undefined : (row.reason ?? undefined),
    };
    return JobSummary.parse(
      row.kind === "generate"
        ? {
            ...common,
            kind: row.kind,
            batchId: row.batch,
            slot: row.idx,
            ordinal: row.ordinal,
          }
        : {
            ...common,
            kind: row.kind,
            assetId: row.asset_id,
            target: row.target,
            successorId: row.successor_id ?? undefined,
            review: row.saved_prompt_id
              ? "saved"
              : row.state === "succeeded"
                ? "pending"
                : "none",
          },
    );
  }
  jobs(view: JobView, cursor?: number): Page<JobSummary> {
    const asc = view === "active";
    const rows = this.rows(
      filters[view] +
        " AND dispatch_seq " +
        (asc ? ">" : "<") +
        " ? ORDER BY dispatch_seq " +
        (asc ? "ASC" : "DESC") +
        " LIMIT 25",
      cursor ?? (asc ? 0 : Number.MAX_SAFE_INTEGER),
    );
    const head = asc ? this.head() : undefined;
    const items = rows.slice(0, 24).map((r) => this.summary(r, head));
    return rows.length > 24
      ? { items, cursor: items.at(-1)!.dispatchSeq }
      : { items };
  }
  job(kind: JobKind, id: string): JobDetail {
    const row = this.lookup(kind, id);
    const summary = this.summary(
      row,
      row.state === "queued" ? this.head() : undefined,
    );
    if (summary.kind === "generate") return summary;
    const task = this.db
      .prepare("SELECT * FROM library_tasks WHERE id=?")
      .get(id)!;
    return JobDetail.parse({
      ...summary,
      revision: task.revision,
      generatedText: task.generated_text ?? undefined,
      editedText: task.edited_text ?? undefined,
      editedName: task.edited_name ?? undefined,
      savedPromptId: task.saved_prompt_id ?? undefined,
    });
  }
  private pending(asset: string, target: PromptRole) {
    return this.db
      .prepare(
        "SELECT id FROM library_tasks WHERE asset_id=? AND target=? AND " +
          filters.active,
      )
      .get(asset, target)?.id;
  }
  private request(
    operation: string,
    key: string,
    payload: unknown,
    create: () => string,
  ) {
    const requestKey = operation + "/" + key;
    const hash = digest({ operation, payload });
    let event: StudioEvent | undefined;
    const taskId = this.store.tx(() => {
      const prior = this.db
        .prepare("SELECT * FROM library_requests WHERE key=?")
        .get(requestKey);
      if (prior) {
        if (prior.body_hash !== hash)
          throw conflict("This key was already used.");
        return String(prior.task_id);
      }
      const id = create();
      this.db
        .prepare(
          "INSERT INTO library_requests(key,body_hash,task_id) VALUES(?,?,?)",
        )
        .run(requestKey, hash, id);
      const row = this.db
        .prepare("SELECT revision FROM library_tasks WHERE id=?")
        .get(id)!;
      event = { taskId: id, revision: Number(row.revision) };
      return id;
    });
    if (event) this.notify(event);
    return taskId;
  }
  describe(key: string, id: string, role: PromptRole = "general") {
    const taskId = this.request("describe", key, { id, role }, () => {
      const { asset, hash } = this.store.input(id);
      if (asset.archived || asset.role !== "prompt-reference")
        throw new Problem(422, "role", "Choose an active prompt reference.");
      const existing = this.pending(id, role);
      if (existing) return String(existing);
      const config = this.profiles.vision();
      config.assertCurrent();
      const task = randomUUID();
      this.db
        .prepare(
          `INSERT INTO library_tasks(id,asset_id,input_hash,target,extractor_revision,state)
 VALUES(?,?,?,?,?,'queued')`,
        )
        .run(task, id, hash, role, config.revision);
      return task;
    });
    return this.job("describe", taskId);
  }
  retryDescription(key: string, id: string) {
    const taskId = this.request("retry", key, { id }, () => {
      const prior = this.lookup("describe", id);
      if (
        !["failed", "interrupted", "cancelled"].includes(prior.state) ||
        this.pending(prior.asset_id, prior.target) ||
        prior.successor_id
      )
        throw conflict("This job cannot be retried.");
      if (
        prior.reason === "stale" ||
        this.profiles.vision().revision !== prior.extractor_revision
      )
        throw conflict(
          "The extractor changed. Request a fresh description in Library.",
        );
      const task = randomUUID();
      this.db
        .prepare(
          `INSERT INTO library_tasks(id,asset_id,input_hash,target,extractor_revision,state,retry_of)
 SELECT ?,asset_id,input_hash,target,extractor_revision,'queued',id FROM library_tasks WHERE id=?`,
        )
        .run(task, id);
      return task;
    });
    return this.job("describe", taskId);
  }
  private edit(id: string, edit: ReviewEdit, save: boolean) {
    const task = this.lookup("describe", id);
    const result = this.db
      .prepare(
        `UPDATE library_tasks SET edited_name=?, edited_text=?,revision=revision+1,updated_at=?
 WHERE id=? AND revision=? AND state='succeeded' AND saved_prompt_id IS NULL RETURNING revision`,
      )
      .get(edit.name, edit.text, Date.now(), id, edit.revision);
    if (!result) throw conflict("Review changed. Reload to compare edits.");
    if (save) {
      if (this.store.input(task.asset_id).asset.archived)
        throw conflict("Restore the source image before saving.");
      const prompt = this.store.insertPrompt(
        edit.name,
        edit.text,
        task.target,
        task.asset_id,
      );
      this.db
        .prepare("UPDATE library_tasks SET saved_prompt_id=? WHERE id=?")
        .run(prompt.id, id);
    }
    return { taskId: id, revision: Number(result.revision) };
  }
  review(id: string, edit: ReviewEdit) {
    this.notify(this.store.tx(() => this.edit(id, edit, false)));
    return this.job("describe", id);
  }
  saveReview(key: string, id: string, edit: ReviewEdit) {
    const task = this.request(
      "save",
      key,
      { id, edit },
      () => this.edit(id, edit, true).taskId,
    );
    return this.store.saved(
      String(this.lookup("describe", task).saved_prompt_id),
    );
  }
  private requestCancel(key: string, kind: JobKind | "batch", id: string) {
    const hash = digest({ kind, id });
    const events: StudioEvent[] = [];
    const stopping = this.store.tx(() => {
      const receipt = this.db
        .prepare("SELECT * FROM cancel_requests WHERE key=?")
        .get(key);
      if (receipt && receipt.body_hash !== hash)
        throw conflict("This key was already used.");
      if (kind === "batch") this.store.batch(id);
      else this.lookup(kind, id);
      const rows =
        kind === "batch"
          ? this.rows("batch=? AND " + filters.active, id)
          : this.rows("kind=? AND id=? AND " + filters.active, kind, id);
      if (receipt)
        return rows.filter(
          (row) => row.dispatch_seq <= Number(receipt.through_seq),
        );
      this.db
        .prepare(
          "INSERT INTO cancel_requests(key,body_hash,target_kind,target_id,through_seq) VALUES(?,?,?,?,?)",
        )
        .run(
          key,
          hash,
          kind,
          id,
          Math.max(0, ...rows.map((row) => row.dispatch_seq)),
        );
      for (const row of rows) {
        if (row.cancel_requested) continue;
        this.db
          .prepare(
            `UPDATE ${table(row)} SET
 state=CASE WHEN state='queued' THEN 'cancelled' ELSE state END,
 cancel_requested=CASE WHEN state='queued' THEN 0 ELSE 1 END,
 updated_at=?,reason=NULL,next_at=0 WHERE id=? AND state=?`,
          )
          .run(Date.now(), row.id, row.state);
        if (kind !== "batch") events.push(this.invalidate(row));
      }
      if (kind === "batch" && rows.some((r) => !r.cancel_requested))
        events.push(this.changed(id));
      return rows;
    });
    for (const row of stopping) {
      if (row.id === this.controller?.id && row.kind === this.controller.kind)
        this.controller.cancellation.abort();
    }
    events.forEach((event) => this.notify(event));
  }
  cancel(key: string, kind: JobKind, id: string) {
    this.requestCancel(key, kind, id);
    return this.job(kind, id);
  }
  cancelBatch(key: string, id: string) {
    this.requestCancel(key, "batch", id);
    return this.store.batch(id);
  }
  stopping(key: string) {
    return !!this.db
      .prepare(
        `SELECT 1 FROM cancel_requests r JOIN jobs j ON
 ((r.target_kind='batch' AND j.batch=r.target_id) OR (r.target_kind=j.kind AND r.target_id=j.id))
 WHERE r.key=? AND j.dispatch_seq<=r.through_seq AND j.cancel_requested=1`,
      )
      .get(key);
  }
}
