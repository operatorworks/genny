import { randomUUID } from "node:crypto";
import {
  type Command,
  type Submit,
  type RecipeSnapshot,
  type Preview,
  type JobState,
} from "@genny/contracts";
import { Problem, digest } from "./common.js";
import { Jobs, table, type JobRow } from "./jobs.js";
import { resolveRecipe } from "./recipes.js";
import { insertAsset, publish } from "./assets.js";
import { compile, prepare } from "./inference/compile.js";
import type { ChildControl } from "./inference/child.js";
import { describeImage } from "./inference/vision.js";
import { poseGuide } from "./inference/pose.js";
import { runJob } from "./inference/spark.js";

const stale = () =>
  new Problem(409, "stale", "Recipe changed. Review a new preview.");
const delays = [2000, 4000, 8000, 16000, 32000];
export class Queue extends Jobs {
  private working = false;

  private replay(key: string, body: string) {
    const row = this.db.prepare("SELECT * FROM requests WHERE key=?").get(key);
    if (!row) return;
    if (row.body_hash !== body)
      throw new Problem(409, "key_conflict", "This key was already used");
    return this.store.batch(String(row.resource_id));
  }
  private async resolve(command: Command, submit?: Submit) {
    const recipe = resolveRecipe(this.store, command);
    const {
      draft,
      text,
      prompts,
      instruction,
      inputs,
      sourceBatchId,
      parentOutputId,
    } = recipe;
    const profile = await this.profiles.select(
      draft.model,
      inputs.length,
      true,
    );
    if (
      (submit && profile.revision !== submit.expectedRevision) ||
      (recipe.requiredRevision && profile.revision !== recipe.requiredRevision)
    )
      throw stale();
    const { directives, effectivePrompts, remainingBytes } = compile(
      text,
      profile,
      submit?.directives ??
        (command.kind === "reroll" ? command.directives : draft.directives),
      recipe.exclude,
      command.kind === "refine",
    );
    const prepared: RecipeSnapshot["inputs"] = [];
    const inserts: (() => void)[] = [];
    let total = 0;
    for (const input of inputs) {
      const source = this.store.read(input.preparedHash ?? input.hash);
      const guide =
        !input.preparedHash &&
        input.asset.role === "pose" &&
        draft.poseMode === "guide";
      const bytes = await prepare(
        guide ? await poseGuide(source) : source,
        profile,
      );
      total += bytes.length;
      if (total > 32 * 1024 * 1024)
        throw new Problem(
          422,
          "input_limit",
          "Reduce total PNG size below 32 MiB",
        );
      prepared.push({ ...input, preparedHash: digest(bytes) });
      if (submit) inserts.push(await publish(this.store, bytes));
    }
    try {
      profile.assertCurrent();
    } catch {
      throw stale();
    }
    const snapshot: RecipeSnapshot = {
      draft,
      text,
      prompts,
      instruction,
      inputs: prepared,
      settings: profile.settings,
      profileId: profile.id,
      revision: profile.revision,
      directives,
    };
    const preview: Preview = {
      directives,
      effectivePrompts,
      remainingBytes,
      revision: profile.revision,
      digest: digest({
        snapshot,
        sourceBatchId,
        parentOutputId,
        effectivePrompts,
        kind: command.kind,
      }),
    };
    return {
      snapshot,
      preview,
      inserts,
      sourceBatchId,
      parentOutputId,
      original: digest(recipe),
    };
  }
  async preview(command: Command) {
    return (await this.resolve(command)).preview;
  }
  private enqueue(batch: string, index: number, ordinal: number) {
    this.db
      .prepare(
        "INSERT INTO attempts(id,batch,idx,ordinal,state) VALUES(?,?,?,?,'queued')",
      )
      .run(randomUUID(), batch, index, ordinal);
  }
  async submit(key: string, input: Submit) {
    key = "submit/" + key;
    const body = digest(input),
      existing = this.replay(key, body);
    if (existing) return existing;
    const { command } = input;
    const r = await this.resolve(command, input).catch((error) => {
      const replay = this.replay(key, body);
      if (replay) return replay;
      throw error;
    });
    if ("slots" in r) return r;
    const batch = randomUUID();
    const result = this.store.tx(() => {
      const prior = this.replay(key, body);
      if (prior) return prior;
      if (
        r.preview.digest !== input.digest ||
        digest(r.preview.directives) !== digest(input.directives) ||
        r.original !== digest(resolveRecipe(this.store, command))
      )
        throw stale();
      r.inserts.forEach((insert) => insert());
      this.db
        .prepare(
          "INSERT INTO batches(id,source_batch,parent_asset,kind,snapshot,created_at) VALUES(?,?,?,?,?,?)",
        )
        .run(
          batch,
          r.sourceBatchId ?? null,
          r.parentOutputId ?? null,
          command.kind,
          JSON.stringify(r.snapshot),
          new Date().toISOString(),
        );
      r.snapshot.inputs.forEach(({ asset, preparedHash }, i) =>
        this.db
          .prepare(
            "INSERT INTO batch_inputs(batch,ordinal,role,asset,prepared_hash) VALUES(?,?,?,?,?)",
          )
          .run(batch, i, asset.role, asset.id, preparedHash),
      );
      r.preview.effectivePrompts.forEach((prompt, i) => {
        this.db
          .prepare(
            "INSERT INTO slots(batch,idx,effective_prompt) VALUES(?,?,?)",
          )
          .run(batch, i, prompt);
        this.enqueue(batch, i, 0);
      });
      this.db
        .prepare("INSERT INTO requests VALUES(?,?,?)")
        .run(key, body, batch);
      return this.store.batch(batch);
    });
    if (result.id === batch)
      this.notify({ batchId: batch, revision: result.revision });
    return result;
  }
  private async revalidate(snapshot: RecipeSnapshot) {
    const p = await this.profiles.select(
      snapshot.draft.model,
      snapshot.inputs.length,
      true,
    );
    if (p.revision !== snapshot.revision || p.id !== snapshot.profileId)
      throw stale();
    return p;
  }
  async retry(key: string, batch: string, index: number) {
    key = ["retry", batch, index, key].join("/");
    const body = digest({ batch, index }),
      existing = this.replay(key, body);
    if (existing) return existing;
    const current = this.store.batch(batch);
    const prior = current.slots[index]?.attempts.at(-1);
    if (!prior || !["failed", "interrupted", "cancelled"].includes(prior.state))
      throw new Problem(
        409,
        "ineligible",
        "Only failed, interrupted or cancelled slots may be retried",
      );
    await this.revalidate(current.snapshot);
    const event = this.store.tx(() => {
      if (this.replay(key, body)) return;
      const slot = this.store.batch(batch).slots[index];
      if (!slot || slot.attempts.at(-1)?.id !== prior.id)
        throw new Problem(
          409,
          "ineligible",
          "Only failed, interrupted or cancelled slots may be retried",
        );
      this.enqueue(batch, index, slot.attempts.length);
      this.db
        .prepare("INSERT INTO requests VALUES(?,?,?)")
        .run(key, body, batch);
      return this.changed(batch);
    });
    if (event) this.notify(event);
    return this.store.batch(batch);
  }
  recover() {
    // The single-owner service starts only after supervisor cleanup.
    for (const row of this.rows("state IN ('dispatching','running')")) {
      this.transition(
        row,
        row.cancel_requested ? "cancelled" : "interrupted",
        row.cancel_requested ? undefined : "restart",
      );
    }
  }
  private transition(
    job: JobRow,
    target: JobState,
    reason?: string,
    next = 0,
    extra?: () => void,
  ) {
    const event = this.store.tx(() => {
      const changed = this.db
        .prepare(
          `UPDATE ${table(job)} SET
        state=?,reason=?,updated_at=?,next_at=?,busy=busy+?,cancel_requested=0
        WHERE id=? AND state=? AND cancel_requested=?`,
        )
        .run(
          target,
          reason ?? null,
          Date.now(),
          next,
          reason === "busy" && next ? 1 : 0,
          job.id,
          job.state,
          Number(target === "cancelled"),
        );
      if (!changed.changes) return;
      extra?.();
      job.state = target;
      return this.invalidate(job);
    });
    if (event) this.notify(event);
    return !!event;
  }
  stop() {
    this.stopped = true;
  }
  get active() {
    return this.working;
  }
  private current(job: JobRow) {
    const row = this.lookup(job.kind, job.id);
    return row.state === job.state && !row.cancel_requested;
  }
  private async execute(job: JobRow, control: ChildControl) {
    if (job.kind === "describe") {
      const task = this.db
        .prepare(
          "SELECT input_hash,extractor_revision FROM library_tasks WHERE id=?",
        )
        .get(job.id)!;
      const image = this.store.read(String(task.input_hash));
      const config = this.profiles.vision();
      if (config.revision !== task.extractor_revision) return "stale" as const;
      if (!control.admitted() || !this.transition(job, "dispatching"))
        return "deferred" as const;
      return describeImage(config, image, job.target, control);
    }
    const { snapshot, slots } = this.store.batch(job.batch);
    const profile = await this.revalidate(snapshot);
    if (!control.admitted()) return "deferred" as const;
    const inputs = snapshot.inputs.map((i) => this.store.read(i.preparedHash));
    if (!control.admitted() || !this.transition(job, "dispatching"))
      return "deferred" as const;
    return runJob(
      this.store.root,
      profile,
      slots[job.idx].attempts.at(-1)!.effectivePrompt,
      inputs,
      control.started,
      this.timeout,
      control.admitted,
      control.running,
      control.signal,
    );
  }
  async tick() {
    if (this.working || this.stopped) return;
    this.working = true;
    try {
      const head = this.head();
      if (!head || head.wait) return;
      const { job } = head;
      const abort = new AbortController();
      this.controller = { kind: job.kind, id: job.id, cancellation: abort };
      const control: ChildControl = {
        signal: abort.signal,
        admitted: () =>
          this.current(job) && !this.paused(job.model) && this.admitted(job),
        running: () =>
          this.current(job) && (!this.memory || this.memory.running()),
        started: () => {
          if (!this.transition(job, "running")) abort.abort();
        },
      };
      let result;
      try {
        result = await this.execute(job, control);
      } catch (error) {
        if (!(error instanceof Problem)) throw error;
        result = error.code;
      }
      if (result === "uncertain") throw Error("Uncertain child termination");
      if (!this.current(job)) {
        this.transition(job, "cancelled");
        return;
      }
      if (result === "deferred") {
        if (job.state !== "queued") this.transition(job, "queued");
      } else if (result === "unavailable" || result === "vision") {
        this.transition(job, "queued", "unavailable", Date.now() + 30000);
      } else if (result === "busy") {
        const { busy } = this.db
          .prepare(`SELECT busy FROM ${table(job)} WHERE id=?`)
          .get(job.id)!;
        const delay = delays[Number(busy)];
        if (delay) this.transition(job, "queued", "busy", Date.now() + delay);
        else this.transition(job, "failed", "busy");
      } else if (result === "resource_exhausted") {
        this.transition(job, "failed", result, 0, () => {
          this.db
            .prepare("INSERT OR REPLACE INTO pauses VALUES(?,?)")
            .run(job.model, Date.now() + 60000);
        });
        await this.profiles.list(true);
      } else if (typeof result === "string") {
        this.transition(job, "failed", result);
      } else if (Buffer.isBuffer(result)) {
        const insert = await publish(this.store, result);
        if (!this.current(job)) {
          this.transition(job, "cancelled");
          return;
        }
        this.transition(job, "succeeded", undefined, 0, () => {
          insert();
          const asset = insertAsset(
            this.store,
            digest(result),
            "Result " + (job.idx + 1),
            "output",
          );
          this.db
            .prepare("UPDATE slots SET output_asset=? WHERE batch=? AND idx=?")
            .run(asset.id, job.batch, job.idx);
        });
      } else {
        this.transition(job, "succeeded", undefined, 0, () => {
          this.db
            .prepare(
              "UPDATE library_tasks SET generated_text=?,edited_text=? WHERE id=?",
            )
            .run(result.text, result.text, job.id);
        });
      }
    } catch {
      this.stop();
      this.fatal();
    } finally {
      this.controller = undefined;
      this.working = false;
    }
  }
}
