CREATE TABLE assets_new (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  blob TEXT NOT NULL REFERENCES blobs(hash),
  role TEXT NOT NULL CHECK (role IN ('character', 'pose', 'scene', 'output', 'prompt-reference')),
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;
INSERT INTO assets_new(seq,id,blob,role,name,archived)
  SELECT seq,id,blob,role,name,archived FROM assets;
DROP TABLE assets;
ALTER TABLE assets_new RENAME TO assets;
CREATE INDEX library_assets ON assets(seq) WHERE role <> 'output';
PRAGMA user_version = 2;
