import sharp from "sharp";
import { randomUUID } from "node:crypto";
import {
  type Command,
  type Submit,
  type RecipeSnapshot,
  type Preview,
  canRetryState,
} from "@genny/contracts";
import { Problem, keyConflict, digest } from "./common.js";
import { Jobs, table, type JobRow } from "./jobs.js";
import { resolveRecipe } from "./recipes.js";
import { insertAsset, publish } from "./assets.js";
import { renderBoard } from "./inference/board.js";
import { compileMapped, compile, prepare } from "./inference/compile.js";
import { ProfileUnavailable } from "./inference/profiles.js";
import type { ChildControl } from "./inference/child.js";
import { describeImage } from "./inference/vision.js";

import { runJob } from "./inference/spark.js";

const stale = () =>
  new Problem(409, "stale", "Recipe changed. Review a new preview.");
const delays = [2000, 4000, 8000, 16000, 32000];
export class Queue extends Jobs {
  private rendering = false;
  private replay(key: string, body: string) {
    const row = this.db.prepare("SELECT * FROM requests WHERE key=?").get(key);
    if (!row) return;
    if (row.body_hash !== body) throw keyConflict();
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
      draft.mapped ? 1 : inputs.length,
      true,
    );
    if (
      (submit && profile.revision !== submit.expectedRevision) ||
      (recipe.requiredRevision && profile.revision !== recipe.requiredRevision)
    )
      throw stale();
    let colors: ReadonlyMap<string, string> = new Map();
    const prepared: RecipeSnapshot["inputs"] = [];
    const inserts: (() => void)[] = [];
    let pending: Buffer | undefined;
    let mapped: Preview["mapped"];
    if (draft.mapped) {
      const { source, settings } = profile;
      if (
        !source ||
        profile.count !== 1 ||
        profile.model !== draft.model ||
        profile.action !== "edit" ||
        settings.width !== settings.height
      )
        throw stale();
      if (this.rendering)
        throw new Problem(
          503,
          "board_busy",
          "Wait for the current board to finish.",
        );
      this.rendering = true;
      try {
        const { scene, bindings } = draft.mapped;
        const began = performance.now();
        const frame = recipe.frozen
          ? {
              board: recipe.frozen,
              bytes: this.store.read(recipe.frozen.preparedHash),
            }
          : await renderBoard(
              scene,
              (id) =>
                this.store.read(
                  recipe.characters![
                    bindings.findIndex((b) => b.figureId === id)
                  ].hash,
                ),
              source,
              settings.width,
            );
        const { board, bytes } = frame;
        if (!recipe.frozen)
          console.info("pose.frame", {
            renderMs: Math.round(performance.now() - began),
            bytes: bytes.length,
            people: bindings.length,
          });
        if ("colors" in frame && frame.colors) colors = frame.colors;
        if (board.width !== source.width || board.height !== source.height)
          throw stale();
        if (bytes.length > Math.min(profile.maxBytes, 32 << 20))
          throw new Problem(
            422,
            "input_bytes",
            "The board exceeds the qualified PNG limit.",
          );
        prepared.push(board);
        if (!submit) mapped = { ...board, png: bytes.toString("base64") };

        if (submit && !recipe.frozen) pending = bytes;
      } finally {
        this.rendering = false;
      }
    }
    const { directives, effectivePrompts, remainingBytes } =
      draft.mapped && !recipe.frozen
        ? compileMapped(
            { ...draft.mapped, freeText: draft.freeText },
            profile,
            colors,
          )
        : compile(
            text,
            profile,
            submit?.directives ??
              (command.kind === "reroll"
                ? command.directives
                : draft.directives),
            recipe.exclude,
            command.kind === "refine" || !!recipe.frozen,
          );
    const region = command.kind === "refine" ? command.region : undefined;
    if (
      region &&
      (profile.action !== "edit" ||
        profile.count !== 1 ||
        profile.source?.width !== 512 ||
        profile.source.height !== 512 ||
        profile.settings.width !== 512 ||
        profile.settings.height !== 512)
    )
      throw stale();
    let total = 0;
    for (const input of inputs) {
      const source = this.store.read(input.preparedHash ?? input.hash);
      const bytes = await prepare(
        region
          ? await sharp(source)
              .extract({
                left: region.left,
                top: region.top,
                width: region.size,
                height: region.size,
              })
              .resize(512)
              .flop(region.mirror === true)
              .removeAlpha()
              .png({ compressionLevel: 9, adaptiveFiltering: true })
              .toBuffer()
          : source,
        profile,
      );
      total += bytes.length;
      if (total > 32 * 1024 * 1024)
        throw new Problem(
          422,
          "input_limit",
          "Reduce total PNG size below 32 MiB",
        );
      prepared.push({ ...input, kind: "asset", preparedHash: digest(bytes) });
      if (submit) inserts.push(await publish(this.store, bytes));
    }
    try {
      profile.assertCurrent();
    } catch {
      throw stale();
    }
    const snapshot: RecipeSnapshot = {
      region,
      draft,
      text: draft.mapped ? effectivePrompts[0] : text,
      characters: recipe.characters,
      prompts,
      instruction,
      inputs: prepared,
      settings: profile.settings,
      profileId: profile.id,
      revision: profile.revision,
      directives,
    };
    const preview: Preview = {
      mapped,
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
    if (pending && submit) {
      if (preview.digest !== submit.digest || submit.directives.length)
        throw stale();
      inserts.push(await publish(this.store, pending));
      try {
        profile.assertCurrent();
      } catch {
        throw stale();
      }
    }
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
      r.snapshot.inputs.forEach((item, i) =>
        this.db
          .prepare(
            "INSERT INTO batch_inputs(batch,ordinal,role,asset,prepared_hash) VALUES(?,?,?,?,?)",
          )
          .run(
            batch,
            i,
            item.kind === "asset" ? item.asset.role : "board",
            item.kind === "asset" ? item.asset.id : null,
            item.preparedHash,
          ),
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
    if (!prior || !canRetryState(prior.state))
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
      this.timeout,
      control,
    );
  }
  protected async dispatch(job: JobRow, control: ChildControl) {
    const started = Date.now();
    let result;
    try {
      result = await this.execute(job, control);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      result = error;
    }
    if (result === "uncertain") throw Error("Uncertain child termination");
    if (!this.current(job)) {
      this.transition(job, "cancelled");
      return;
    }
    if (result instanceof ProfileUnavailable) {
      this.transition(job, "queued", "unavailable", Date.now() + 30000);
    } else if (result instanceof Problem) {
      this.transition(job, "failed", result.code);
    } else if (result === "deferred") {
      if (job.state !== "queued") this.transition(job, "queued");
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
      if (job.kind !== "generate") throw Error("Unexpected image result");
      const insert = await publish(this.store, result);
      if (this.store.batch(job.batch).snapshot.draft.mapped)
        console.info("pose.output", {
          queueMs: started - job.created_at,
          firstOutputMs: Date.now() - job.created_at,
        });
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
      if (job.kind !== "describe") throw Error("Unexpected description result");
      this.transition(job, "succeeded", undefined, 0, () => {
        this.db
          .prepare(
            "UPDATE library_tasks SET generated_text=?,edited_text=? WHERE id=?",
          )
          .run(result.text, result.text, job.id);
      });
    }
  }
}
