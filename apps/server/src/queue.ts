import { randomUUID } from "node:crypto";
import {
  type Command,
  type Submit,
  type RecipeSnapshot,
  type Preview,
  type StudioEvent,
} from "@genny/contracts";
import { Problem, digest } from "./common.js";
import { Store } from "./store.js";
import { resolveRecipe } from "./recipes.js";
import { insertAsset, publish } from "./assets.js";
import { Profiles } from "./inference/profiles.js";
import { compile, prepare } from "./inference/compile.js";
import type { memoryGuard } from "./inference/memory.js";
import { describeImage, visionBusy } from "./inference/vision.js";
import { poseGuide } from "./inference/pose.js";
import { runJob } from "./inference/spark.js";

const stale = () =>
  new Problem(409, "stale", "Recipe changed. Review a new preview.");
const delays = [2000, 4000, 8000, 16000, 32000];
type Job = {
  id: string;
  batch: string;
  idx: number;
  busy: number;
  model: string;
  effective_prompt: string;
};
export class Queue {
  private working = false;
  private stopped = false;
  constructor(
    readonly store: Store,
    readonly profiles: Profiles,
    private notify: (event: StudioEvent) => void,
    private fatal: () => void,
    private timeout = 900000,
    private memory?: ReturnType<typeof memoryGuard>,
  ) {}
  get db() {
    return this.store.db;
  }
  private changed(batchId: string) {
    const { revision } = this.db
      .prepare(
        "UPDATE batches SET revision=revision+1 WHERE id=? RETURNING revision",
      )
      .get(batchId)!;
    return { batchId, revision: Number(revision) };
  }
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
    if (!prior || !["failed", "interrupted"].includes(prior.state))
      throw new Problem(
        409,
        "ineligible",
        "Only failed or interrupted slots may be retried",
      );
    await this.revalidate(current.snapshot);
    const event = this.store.tx(() => {
      if (this.replay(key, body)) return;
      const slot = this.store.batch(batch).slots[index];
      if (!slot || slot.attempts.at(-1)?.id !== prior.id)
        throw new Problem(
          409,
          "ineligible",
          "Only failed or interrupted slots may be retried",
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
    for (const row of this.db
      .prepare(
        "SELECT id,batch FROM attempts WHERE state IN ('dispatching','running')",
      )
      .all()) {
      this.notify(
        this.store.tx(() => {
          this.db
            .prepare(
              "UPDATE attempts SET state='interrupted',reason='restart',updated_at=? WHERE id=?",
            )
            .run(Date.now(), row.id);
          return this.changed(String(row.batch));
        }),
      );
    }
  }
  private paused(model: string) {
    return (
      this.stopped ||
      this.profiles.paused(model) ||
      !!this.db
        .prepare("SELECT 1 FROM pauses WHERE model=? AND until_time>?")
        .get(model, Date.now())
    );
  }
  private transition(
    job: Job,
    state: string,
    reason?: string,
    next = 0,
    extra?: () => void,
  ) {
    this.notify(
      this.store.tx(() => {
        extra?.();
        const change = this.db
          .prepare(
            "UPDATE attempts SET state=?,reason=?,updated_at=?,next_at=?,busy=busy+? WHERE id=? AND (?!='dispatching' OR state='queued')",
          )
          .run(
            state,
            reason ?? null,
            Date.now(),
            next,
            reason === "busy" && next ? 1 : 0,
            job.id,
            state,
          );
        if (!change.changes) throw new Error("claim failed");
        return this.changed(job.batch);
      }),
    );
  }
  stop() {
    this.stopped = true;
  }
  get active() {
    return this.working;
  }
  async describe(id: string) {
    const { asset, hash } = this.store.input(id);
    if (asset.archived || asset.role !== "prompt-reference")
      throw new Problem(422, "role", "Choose an active prompt reference.");
    if (
      this.working ||
      this.paused("vision") ||
      (this.memory && !this.memory.admit(0))
    )
      throw visionBusy();
    this.working = true;
    try {
      const text = await describeImage(
        this.profiles.vision(),
        this.store.read(hash),
        this.memory?.running,
      );
      return { text };
    } finally {
      this.working = false;
    }
  }
  async tick() {
    if (this.working || this.stopped) return;
    this.working = true;
    try {
      const jobs = this.db
        .prepare(
          `SELECT a.id,a.batch,a.idx,a.busy,s.effective_prompt,json_extract(b.snapshot,'$.draft.model') model
   FROM attempts a JOIN slots s USING(batch,idx) JOIN batches b ON b.id=a.batch
   WHERE a.state='queued' AND a.next_at<=? ORDER BY a.created_at,a.rowid`,
        )
        .all(Date.now()) as Job[];
      const job = jobs.find((j) => !this.paused(j.model));
      if (!job) return;
      const { snapshot } = this.store.batch(job.batch);
      const admitted = () =>
        !this.paused(job.model) &&
        (!this.memory || this.memory.admit(snapshot.inputs.length));
      if (!admitted()) return;
      let profile, inputs;
      try {
        inputs = snapshot.inputs.map((i) => this.store.read(i.preparedHash));
        profile = await this.revalidate(snapshot);
      } catch (error) {
        if (this.paused(job.model)) return;
        if (error instanceof Problem && error.code === "unavailable") {
          this.transition(job, "queued", "unavailable", Date.now() + 30000);
        } else
          this.transition(
            job,
            "failed",
            error instanceof Problem ? error.code : "revalidation",
          );
        return;
      }
      if (!admitted()) return;
      this.transition(job, "dispatching");
      const result = await runJob(
        this.store.root,
        profile,
        job.effective_prompt,
        inputs,
        () => this.transition(job, "running"),
        this.timeout,
        admitted,
        this.memory?.running,
      );
      if (result === "deferred") {
        this.transition(job, "queued");
        return;
      }
      if (result === "uncertain") {
        this.stop();
        this.fatal();
        return;
      }
      if (result === "busy" && job.busy < delays.length) {
        this.transition(job, "queued", "busy", Date.now() + delays[job.busy]);
      } else if (result === "resource_exhausted") {
        this.transition(job, "failed", result, 0, () => {
          this.db
            .prepare("INSERT OR REPLACE INTO pauses VALUES(?,?)")
            .run(job.model, Date.now() + 60000);
        });
        await this.profiles.list(true);
      } else if (typeof result === "string")
        this.transition(job, "failed", result);
      else {
        const insert = await publish(this.store, result);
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
      }
    } catch {
      this.stop();
      this.fatal();
    } finally {
      this.working = false;
    }
  }
}
