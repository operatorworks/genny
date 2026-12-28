CREATE TABLE blobs (
  hash TEXT PRIMARY KEY,
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  bytes INTEGER NOT NULL CHECK (bytes > 0)
) STRICT;

CREATE TABLE assets (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  blob TEXT NOT NULL REFERENCES blobs(hash),
  role TEXT NOT NULL CHECK (role IN ('character', 'pose', 'scene', 'output')),
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;
CREATE INDEX library_assets ON assets(seq) WHERE role <> 'output';

CREATE TABLE prompts (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;

CREATE TABLE batches (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  source_batch TEXT REFERENCES batches(id),
  parent_asset TEXT REFERENCES assets(id),
  kind TEXT NOT NULL CHECK (kind IN ('grid', 'reroll', 'vary', 'refine')),
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX batch_children ON batches(source_batch);

CREATE TABLE batch_inputs (
  batch TEXT NOT NULL REFERENCES batches(id),
  ordinal INTEGER NOT NULL,
  role TEXT NOT NULL,
  asset TEXT NOT NULL REFERENCES assets(id),
  prepared_hash TEXT NOT NULL REFERENCES blobs(hash),
  PRIMARY KEY (batch, ordinal)
) STRICT;

CREATE TABLE slots (
  batch TEXT NOT NULL REFERENCES batches(id),
  idx INTEGER NOT NULL CHECK (idx BETWEEN 0 AND 3),
  effective_prompt TEXT NOT NULL,
  output_asset TEXT UNIQUE REFERENCES assets(id),
  PRIMARY KEY (batch, idx)
) STRICT;

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  batch TEXT NOT NULL,
  idx INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'dispatching', 'running', 'succeeded', 'failed', 'interrupted')),
  next_at INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  busy INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (batch, idx) REFERENCES slots(batch, idx),
  UNIQUE (batch, idx, ordinal)
) STRICT;
CREATE INDEX eligible_attempts ON attempts(next_at, created_at) WHERE state = 'queued';
CREATE UNIQUE INDEX pending_attempt ON attempts(batch, idx)
  WHERE state IN ('queued', 'dispatching', 'running');

CREATE TABLE pauses (
  model TEXT PRIMARY KEY,
  until_time INTEGER NOT NULL
) STRICT;
CREATE TABLE requests (
  key TEXT PRIMARY KEY,
  body_hash TEXT NOT NULL,
  resource_id TEXT NOT NULL REFERENCES batches(id)
) STRICT;
PRAGMA user_version = 1;
