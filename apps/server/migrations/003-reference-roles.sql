CREATE TABLE assets_new (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  blob TEXT NOT NULL REFERENCES blobs(hash),
  role TEXT NOT NULL CHECK (role IN ('character', 'pose', 'scene', 'outfit', 'object', 'output', 'prompt-reference')),
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;
INSERT INTO assets_new(seq,id,blob,role,name,archived)
  SELECT seq,id,blob,role,name,archived FROM assets;
DROP TABLE assets;
ALTER TABLE assets_new RENAME TO assets;
CREATE INDEX library_assets ON assets(seq) WHERE role <> 'output';

ALTER TABLE prompts ADD COLUMN role TEXT NOT NULL DEFAULT 'general'
  CHECK (role IN ('general','outfit','body','expression','composition','style','lighting','hair','object','palette'));
ALTER TABLE prompts ADD COLUMN source_asset TEXT REFERENCES assets(id);

CREATE TABLE character_profiles (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  character TEXT NOT NULL REFERENCES assets(id),
  body_prompt TEXT REFERENCES prompts(id),
  hair_prompt TEXT REFERENCES prompts(id),
  outfit_asset TEXT REFERENCES assets(id),
  outfit_prompt TEXT REFERENCES prompts(id),
  CHECK (outfit_asset IS NULL OR outfit_prompt IS NULL)
) STRICT;

CREATE TABLE attempts_new (
  id TEXT PRIMARY KEY,
  batch TEXT NOT NULL,
  idx INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'dispatching', 'running', 'succeeded', 'failed', 'interrupted','cancelled')),
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0,1)),
  next_at INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  busy INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (batch, idx) REFERENCES slots(batch, idx),
  UNIQUE (batch, idx, ordinal)
) STRICT;
INSERT INTO attempts_new(rowid,id,batch,idx,ordinal,state,next_at,reason,created_at,updated_at,busy)
  SELECT rowid,id,batch,idx,ordinal,state,next_at,reason,created_at,updated_at,busy FROM attempts;
DROP TABLE attempts;
ALTER TABLE attempts_new RENAME TO attempts;
CREATE INDEX eligible_attempts ON attempts(next_at, created_at) WHERE state = 'queued';
CREATE UNIQUE INDEX pending_attempt ON attempts(batch, idx)
  WHERE state IN ('queued', 'dispatching', 'running');


CREATE TABLE library_tasks (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'describe' CHECK (kind='describe'),
  asset_id TEXT NOT NULL REFERENCES assets(id),
  input_hash TEXT NOT NULL REFERENCES blobs(hash),
  target TEXT NOT NULL CHECK (target IN ('general','outfit','body','expression','composition','style','lighting','hair','object','palette')),
  extractor_revision TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  state TEXT NOT NULL CHECK (state IN ('queued','dispatching','running','succeeded','failed','interrupted','cancelled')),
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0,1)),
  next_at INTEGER NOT NULL DEFAULT 0,
  busy INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  retry_of TEXT UNIQUE REFERENCES library_tasks(id),
  generated_text TEXT,
  edited_text TEXT,
  edited_name TEXT,
  saved_prompt_id TEXT UNIQUE REFERENCES prompts(id),
  CHECK (state='succeeded' OR (generated_text IS NULL AND edited_text IS NULL
    AND edited_name IS NULL AND saved_prompt_id IS NULL))
) STRICT;
CREATE UNIQUE INDEX pending_task ON library_tasks(asset_id,target,kind)
  WHERE state IN ('queued','dispatching','running');
CREATE INDEX eligible_tasks ON library_tasks(next_at,seq) WHERE state='queued';

CREATE TABLE library_requests (
  key TEXT PRIMARY KEY,
  body_hash TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES library_tasks(id)
) STRICT;
CREATE TABLE cancel_requests (
  key TEXT PRIMARY KEY,
  body_hash TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('generate','describe','batch')),
  through_seq INTEGER NOT NULL,
  target_id TEXT NOT NULL
) STRICT;

CREATE TABLE dispatch_order (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('generate','describe')),
  work_id TEXT NOT NULL,
  UNIQUE(kind,work_id)
) STRICT;
INSERT INTO dispatch_order(kind,work_id)
  SELECT 'generate',id FROM attempts ORDER BY created_at,rowid;
CREATE TRIGGER dispatch_attempt AFTER INSERT ON attempts BEGIN
  INSERT INTO dispatch_order(kind,work_id) VALUES ('generate',NEW.id);
END;
CREATE TRIGGER dispatch_task AFTER INSERT ON library_tasks BEGIN
  INSERT INTO dispatch_order(kind,work_id) VALUES ('describe',NEW.id);
END;
CREATE TRIGGER frozen_task BEFORE UPDATE OF input_hash,extractor_revision,asset_id,target ON library_tasks BEGIN
  SELECT RAISE(ABORT,'Frozen task input');
END;

CREATE VIEW jobs AS
  SELECT d.seq AS dispatch_seq,d.kind,a.id,a.state,a.cancel_requested,a.created_at,
    a.next_at,a.reason,a.batch,a.idx,a.ordinal,NULL AS asset_id,NULL AS target,
    NULL AS saved_prompt_id,b.kind AS origin,json_extract(b.snapshot,'$.draft.model') AS model,
    json_array_length(b.snapshot,'$.inputs') AS image_count, NULL AS successor_id, NULL AS extractor_revision
  FROM attempts a JOIN batches b ON b.id=a.batch
    JOIN dispatch_order d ON d.kind='generate' AND d.work_id=a.id
  UNION ALL
  SELECT d.seq,d.kind,t.id,t.state,t.cancel_requested,t.created_at,t.next_at,t.reason,
    NULL,NULL,NULL,t.asset_id,t.target,t.saved_prompt_id,'prompt-reference','vision',0,
    (SELECT id FROM library_tasks WHERE retry_of=t.id),t.extractor_revision
  FROM library_tasks t JOIN dispatch_order d ON d.kind='describe' AND d.work_id=t.id;
PRAGMA user_version=3;
