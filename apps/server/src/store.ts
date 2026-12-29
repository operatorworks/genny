import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  Asset,
  Batch,
  SavedPrompt,
  hash,
  imageUrl,
  type Page,
} from "@genny/contracts";
import { digest, Problem } from "./common.js";

type Library = { assets: Asset; prompts: SavedPrompt; batches: Batch };
const pageSize = 24;

function missing(): never {
  throw new Problem(404, "missing", "The requested item does not exist.");
}

export class Store {
  readonly db: DatabaseSync;
  readonly blobs: string;

  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    this.blobs = join(root, "blobs");
    mkdirSync(this.blobs, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(root, "genny.sqlite"));
    try {
      this.db.exec(
        "PRAGMA foreign_keys=OFF; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL",
      );
      this.tx(() => {
        const version = this.db.prepare("PRAGMA user_version").get()!
          .user_version;
        if (version === 0) {
          this.db.exec(
            readFileSync(
              new URL("../migrations/001-initial.sql", import.meta.url),
              "utf8",
            ),
          );
        }
        if (version === 0 || version === 1) {
          this.db.exec(
            readFileSync(
              new URL(
                "../migrations/002-prompt-reference.sql",
                import.meta.url,
              ),
              "utf8",
            ),
          );
          if (this.db.prepare("PRAGMA foreign_key_check").get())
            throw Error("Inconsistent library references");
        } else if (version !== 2) {
          throw new Error("Unsupported Genny database version");
        }
      });
      this.db.exec("PRAGMA foreign_keys=ON");
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  read(expected: string): Buffer {
    const path = join(this.blobs, hash.parse(expected) + ".png");
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch {
      throw new Problem(
        503,
        "missing_blob",
        "An image is unavailable. Restore it from backup.",
      );
    }
    if (digest(bytes) !== expected) {
      throw new Problem(
        503,
        "corrupt_blob",
        "An image failed verification. Restore it from backup.",
      );
    }
    return bytes;
  }

  image(id: string) {
    return this.read(this.input(id).hash);
  }

  input(id: string) {
    const row =
      this.db
        .prepare(
          "SELECT a.id, a.role, a.name, a.archived, b.width, b.height, b.hash FROM assets a JOIN blobs b ON b.hash=a.blob WHERE a.id=?",
        )
        .get(id) ?? missing();
    const { hash, ...fields } = row;
    const asset = Asset.parse({
      ...fields,
      archived: !!fields.archived,
      imageUrl: imageUrl(id),
    });
    return { asset, hash: String(hash) };
  }

  saved(id: string) {
    const row =
      this.db
        .prepare("SELECT id,name,text,archived FROM prompts WHERE id=?")
        .get(id) ?? missing();
    return SavedPrompt.parse({ ...row, archived: !!row.archived });
  }

  prompt(name: string, text: string) {
    const prompt = SavedPrompt.parse({
      id: randomUUID(),
      name,
      text,
      archived: false,
    });
    this.db
      .prepare("INSERT INTO prompts(id,name,text) VALUES(?,?,?)")
      .run(prompt.id, prompt.name, prompt.text);
    return prompt;
  }

  patch(
    table: "assets" | "prompts",
    id: string,
    change: { name?: string; archived?: boolean },
  ) {
    const outputGuard = table === "assets" ? " AND role <> 'output'" : "";
    const update = this.db.prepare(
      `UPDATE ${table} SET name=coalesce(?,name), archived=coalesce(?,archived) WHERE id=?${outputGuard}`,
    );
    const archived =
      change.archived === undefined ? null : Number(change.archived);
    if (!update.run(change.name ?? null, archived, id).changes) missing();
    return table === "assets" ? this.input(id).asset : this.saved(id);
  }

  page<K extends keyof Library>(
    table: K,
    cursor = Number.MAX_SAFE_INTEGER,
  ): Page<Library[K]> {
    // Sequence numbers stay fixed across renames, archival and concurrent inserts.
    const libraryFilter = table === "assets" ? " AND role <> 'output'" : "";
    const rows = this.db
      .prepare(
        `SELECT seq,id FROM ${table} WHERE seq<?${libraryFilter} ORDER BY seq DESC LIMIT ?`,
      )
      .all(cursor, pageSize + 1);
    const load = {
      assets: (id: string) => this.input(id).asset,
      prompts: (id: string) => this.saved(id),
      batches: (id: string) => this.batch(id),
    }[table];
    const items = rows
      .slice(0, pageSize)
      .map((row) => load(String(row.id)) as Library[K]);
    return rows.length <= pageSize
      ? { items }
      : { items, cursor: Number(rows[pageSize - 1].seq) };
  }

  batch(id: string): Batch {
    const row =
      this.db.prepare("SELECT * FROM batches WHERE id=?").get(id) ?? missing();
    const attempts = this.db.prepare(
      "SELECT id,state,reason FROM attempts WHERE batch=? AND idx=? ORDER BY ordinal",
    );
    const slots = this.db
      .prepare("SELECT * FROM slots WHERE batch=? ORDER BY idx")
      .all(id)
      .map((slot) => ({
        index: slot.idx,
        outputId: slot.output_asset ?? undefined,
        attempts: attempts.all(id, slot.idx).map((a) => ({
          id: a.id,
          state: a.state,
          reason: a.reason ?? undefined,
          effectivePrompt: slot.effective_prompt,
        })),
      }));
    const active = slots.some((s) =>
      ["queued", "dispatching", "running"].includes(
        String(s.attempts.at(-1)?.state),
      ),
    );
    const completed = slots.filter((s) => s.outputId).length;
    const status = active
      ? "active"
      : completed === slots.length
        ? "complete"
        : completed
          ? "partial"
          : "failed";
    return Batch.parse({
      id,
      sourceBatchId: row.source_batch ?? undefined,
      parentOutputId: row.parent_asset ?? undefined,
      kind: row.kind,
      createdAt: row.created_at,
      revision: row.revision,
      snapshot: JSON.parse(String(row.snapshot)),
      slots,
      status,
    });
  }
}
