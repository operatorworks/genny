import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import {
  copyFileSync,
  mkdtempSync,
  rmSync,
  existsSync,
  chmodSync,
  mkdirSync,
  readFileSync,
} from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  Asset,
  SavedPose,
  type CreatePose,
  type PoseChange,
  type PoseScene,
  ImageTags,
  type ImageUse,
  Batch,
  CharacterProfile,
  CreateCharacterProfile,
  type PromptRole,
  SavedPrompt,
  StyleSelection,
  hash,
  imageUrl,
  type Page,
} from "@genny/contracts";
import { insertAsset } from "./assets.js";
import { digest, Problem } from "./common.js";

type Library = {
  assets: Asset;
  prompts: SavedPrompt;
  batches: Batch;
  "character-profiles": CharacterProfile;
};
const tables = {
  assets: "assets",
  prompts: "prompts",
  batches: "batches",
  "character-profiles": "character_profiles",
} satisfies Record<keyof Library, string>;
const pageSize = 24;

function parsePose(row: Record<string, unknown>) {
  return SavedPose.parse({
    ...row,
    archived: !!row.archived,
    scene: JSON.parse(String(row.scene)),
  });
}
function missing(): never {
  throw new Problem(404, "missing", "The requested item does not exist.");
}

// Only bootstrap a genuinely empty database. A zero user_version on an
// existing schema is not evidence that it is safe to run the initial DDL.
function libraryVersion(db: DatabaseSync) {
  const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (
    version === 7 ||
    version === 6 ||
    version === 5 ||
    (version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get())
  )
    return version;
  throw Error("Unsupported Genny database version. Use a fresh data root.");
}

// SQLite can create sidecars even in read-only mode. A checkpointed
// database can be inspected directly. Replay a pending WAL only in a
// private copy so recovery never touches an incompatible library.
function preflightLibrary(path: string) {
  const scratch = existsSync(path + "-wal")
    ? mkdtempSync(join(tmpdir(), "genny-preflight-"))
    : undefined;
  try {
    let source = pathToFileURL(path).href + "?immutable=1";
    if (scratch) {
      source = join(scratch, "genny.sqlite");
      copyFileSync(path, source);
      copyFileSync(path + "-wal", source + "-wal");
    }
    const existing = new DatabaseSync(source, { readOnly: true });
    try {
      libraryVersion(existing);
    } finally {
      existing.close();
    }
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

export class Store {
  readonly db: DatabaseSync;
  readonly blobs: string;

  constructor(readonly root: string) {
    const path = join(root, "genny.sqlite");
    if (existsSync(path)) preflightLibrary(path);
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
        const version = libraryVersion(this.db);
        const migrate = (file: string) =>
          this.db.exec(
            readFileSync(
              new URL("../migrations/" + file, import.meta.url),
              "utf8",
            ),
          );
        if (version === 0) {
          migrate("001-initial.sql");
          migrate("002-prompt-reference.sql");
          migrate("003-reference-roles.sql");
          migrate("004-board.sql");
          migrate("005-pose3d.sql");
        }
        if (version < 6) migrate("006-library-images.sql");
        if (version < 7) migrate("007-saved-poses.sql");
        if (this.db.prepare("PRAGMA foreign_key_check").get())
          throw Error("Inconsistent library references");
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
      ...(fields.role === "image"
        ? {
            tags: this.db
              .prepare("SELECT tag FROM asset_tags WHERE asset=? ORDER BY tag")
              .all(id)
              .map((row) => row.tag),
          }
        : {}),
    });
    return { asset, hash: String(hash) };
  }

  checkPoseSource(scene: PoseScene) {
    const { origin } = scene;
    if (origin.kind !== "photo") return;
    const { asset, hash } = this.input(origin.assetId);
    if (asset.archived)
      throw new Problem(
        409,
        "archived",
        "Restore or remove the archived selection.",
      );
    if (
      asset.role !== "pose" ||
      hash !== origin.hash ||
      asset.width !== scene.width ||
      asset.height !== scene.height
    )
      throw new Problem(409, "source", "Review the original pose again.");
  }
  poses() {
    return this.db
      .prepare(
        "SELECT id,name,scene,archived,revision FROM saved_poses ORDER BY seq DESC",
      )
      .all()
      .map(parsePose);
  }
  private pose(id: string) {
    const row = this.db
      .prepare(
        "SELECT id,name,scene,archived,revision FROM saved_poses WHERE id=?",
      )
      .get(id);
    return row && parsePose(row);
  }
  createPose(input: CreatePose) {
    return this.tx(() => {
      const existing = this.pose(input.id);
      if (existing) {
        if (
          existing.name === input.name &&
          JSON.stringify(existing.scene) === JSON.stringify(input.scene)
        )
          return existing;
        throw new Problem(409, "conflict", "This pose ID is already in use.");
      }
      this.checkPoseSource(input.scene);
      this.db
        .prepare(
          "INSERT INTO saved_poses(id,name,scene,revision,archived) VALUES (?,?,?,1,0)",
        )
        .run(input.id, input.name, JSON.stringify(input.scene));
      return this.pose(input.id)!;
    });
  }
  updatePose(id: string, change: PoseChange) {
    return this.tx(() => {
      const current = this.pose(id) ?? missing();
      if (change.revision !== current.revision)
        throw new Problem(
          409,
          "conflict",
          "This pose changed elsewhere. Reload or save a copy.",
        );
      if (change.scene) this.checkPoseSource(change.scene);
      const next = { ...current, ...change };
      this.db
        .prepare(
          "UPDATE saved_poses SET name=?,scene=?,archived=?,revision=revision+1 WHERE id=?",
        )
        .run(next.name, JSON.stringify(next.scene), Number(next.archived), id);
      return this.pose(id)!;
    });
  }
  replaceTags(id: string, tags: string[]) {
    if (this.input(id).asset.role !== "image")
      throw new Problem(422, "role", "Only uploaded images have tags.");
    if (!this.db.isTransaction)
      throw Error("Tag changes require a transaction");
    const values = ImageTags.parse(tags);
    this.db.prepare("DELETE FROM asset_tags WHERE asset=?").run(id);
    const add = this.db.prepare(
      "INSERT INTO asset_tags(asset,tag) VALUES(?,?)",
    );
    for (const tag of values) add.run(id, tag);
    return this.input(id).asset;
  }
  patchAsset(
    id: string,
    {
      tags,
      ...changes
    }: { tags?: string[]; name?: string; archived?: boolean },
  ) {
    return this.tx(() => {
      const asset = this.patch("assets", id, changes);
      return tags ? this.replaceTags(id, tags) : asset;
    });
  }
  useImage(id: string, { role, restore }: ImageUse) {
    return this.tx(() => {
      const { asset, hash } = this.input(id);
      if (asset.role !== "image" || asset.archived)
        throw new Problem(422, "role", "Choose an active uploaded image.");
      const row = this.db
        .prepare(
          "SELECT id,archived FROM assets WHERE source_asset=? AND role=?",
        )
        .get(id, role);
      if (!row) return insertAsset(this, hash, asset.name, role, id);
      if (row.archived) {
        if (!restore)
          throw new Problem(409, "restore", "Restore the archived reference?");
        this.patch("assets", String(row.id), { archived: false });
      }
      return this.input(String(row.id)).asset;
    });
  }

  saved(id: string) {
    const row =
      this.db
        .prepare(
          "SELECT id,name,text,archived,role,source_asset FROM prompts WHERE id=?",
        )
        .get(id) ?? missing();
    const { source_asset, ...fields } = row;
    return SavedPrompt.parse({
      ...fields,
      archived: !!fields.archived,
      ...(source_asset ? { sourceAssetId: source_asset } : {}),
    });
  }

  private activeMember(
    member: { archived: boolean; role: string },
    role: string,
  ) {
    if (member.role !== role)
      throw new Problem(422, "role", "Choose a " + role + " reference.");
    if (member.archived)
      throw new Problem(
        409,
        "archived",
        "Restore the archived reference first.",
      );
  }

  prompt(
    name: string,
    text: string,
    role: PromptRole = "general",
    sourceAssetId?: string,
  ) {
    return this.tx(() => this.insertPrompt(name, text, role, sourceAssetId));
  }

  editPrompt(
    id: string,
    edit: {
      name: string;
      text: string;
      expectedName: string;
      expectedText: string;
    },
  ) {
    return this.tx(() => {
      const current = this.saved(id);
      if (current.archived)
        throw new Problem(
          409,
          "archived",
          "Restore the archived prompt first.",
        );
      if (
        current.name !== edit.expectedName ||
        current.text !== edit.expectedText
      )
        throw new Problem(
          409,
          "stale",
          "Prompt changed. Reopen it to review the latest version.",
        );
      if (current.role === "style")
        StyleSelection.parse({ name: edit.name, text: edit.text });
      this.db
        .prepare("UPDATE prompts SET name=?, text=? WHERE id=?")
        .run(edit.name, edit.text, id);
      return this.saved(id);
    });
  }

  insertPrompt(
    name: string,
    text: string,
    role: PromptRole,
    sourceAssetId?: string,
  ) {
    const prompt = SavedPrompt.parse({
      id: randomUUID(),
      name,
      text,
      role,
      archived: false,
      ...(sourceAssetId !== undefined ? { sourceAssetId } : {}),
    });
    if (role === "style")
      StyleSelection.parse({ name: prompt.name, text: prompt.text });
    if (sourceAssetId)
      this.activeMember(this.input(sourceAssetId).asset, "prompt-reference");
    this.db
      .prepare(
        "INSERT INTO prompts(id,name,text,role,source_asset) VALUES(?,?,?,?,?)",
      )
      .run(
        prompt.id,
        prompt.name,
        prompt.text,
        prompt.role,
        sourceAssetId ?? null,
      );
    return prompt;
  }

  characterProfile(id: string) {
    const row =
      this.db.prepare("SELECT * FROM character_profiles WHERE id=?").get(id) ??
      missing();
    return CharacterProfile.parse({
      id,
      name: row.name,
      archived: !!row.archived,
      characterId: row.character,
      ...(row.body_prompt ? { bodyPromptId: row.body_prompt } : {}),
      ...(row.hair_prompt ? { hairPromptId: row.hair_prompt } : {}),
      ...(row.outfit_asset
        ? { outfit: { kind: "image", assetId: row.outfit_asset } }
        : {}),
      ...(row.outfit_prompt
        ? { outfit: { kind: "text", promptId: row.outfit_prompt } }
        : {}),
    });
  }

  createProfile(input: CreateCharacterProfile) {
    const { name, characterId, bodyPromptId, hairPromptId, outfit } =
      CreateCharacterProfile.parse(input);
    return this.tx(() => {
      this.activeMember(this.input(characterId).asset, "character");
      if (bodyPromptId) this.activeMember(this.saved(bodyPromptId), "body");
      if (hairPromptId) this.activeMember(this.saved(hairPromptId), "hair");
      if (outfit?.kind === "image")
        this.activeMember(this.input(outfit.assetId).asset, "outfit");
      if (outfit?.kind === "text")
        this.activeMember(this.saved(outfit.promptId), "outfit");
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO character_profiles(id,name,character,body_prompt,hair_prompt,outfit_asset,outfit_prompt) VALUES(?,?,?,?,?,?,?)",
        )
        .run(
          id,
          name,
          characterId,
          bodyPromptId ?? null,
          hairPromptId ?? null,
          outfit?.kind === "image" ? outfit.assetId : null,
          outfit?.kind === "text" ? outfit.promptId : null,
        );
      return this.characterProfile(id);
    });
  }

  patch(
    table: Exclude<keyof Library, "batches">,
    id: string,
    change: { name?: string; archived?: boolean },
  ) {
    if (
      table === "prompts" &&
      change.name !== undefined &&
      this.saved(id).role === "style"
    )
      StyleSelection.shape.name.parse(change.name);
    const outputGuard = table === "assets" ? " AND role <> 'output'" : "";
    const update = this.db.prepare(
      `UPDATE ${tables[table]} SET name=coalesce(?,name), archived=coalesce(?,archived) WHERE id=?${outputGuard}`,
    );
    const archived =
      change.archived === undefined ? null : Number(change.archived);
    if (!update.run(change.name ?? null, archived, id).changes) missing();
    if (table === "assets") return this.input(id).asset;
    if (table === "prompts") return this.saved(id);
    return this.characterProfile(id);
  }

  page<K extends keyof Library>(
    table: K,
    cursor = Number.MAX_SAFE_INTEGER,
  ): Page<Library[K]> {
    // Sequence numbers stay fixed across renames, archival and concurrent inserts.
    const libraryFilter = table === "assets" ? " AND role <> 'output'" : "";
    const rows = this.db
      .prepare(
        `SELECT seq,id FROM ${tables[table]} WHERE seq<?${libraryFilter} ORDER BY seq DESC LIMIT ?`,
      )
      .all(cursor, pageSize + 1);
    const load = {
      assets: (id: string) => this.input(id).asset,
      prompts: (id: string) => this.saved(id),
      "character-profiles": (id: string) => this.characterProfile(id),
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
      "SELECT id,state,reason,cancel_requested FROM attempts WHERE batch=? AND idx=? ORDER BY ordinal",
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
          cancelRequested: !!a.cancel_requested,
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
          : slots.every((s) => s.attempts.at(-1)?.state === "cancelled")
            ? "cancelled"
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
