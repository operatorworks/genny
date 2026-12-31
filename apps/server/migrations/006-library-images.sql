CREATE TABLE assets_new (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  blob TEXT NOT NULL REFERENCES blobs(hash),
  role TEXT NOT NULL CHECK (role IN ('character', 'pose', 'scene', 'outfit', 'object', 'output', 'prompt-reference', 'image')),
  source_asset TEXT REFERENCES assets_new(id) CHECK (source_asset IS NULL OR role IN ('character','pose','prompt-reference')),
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  UNIQUE(source_asset,role)
) STRICT;
INSERT INTO assets_new(seq,id,blob,role,name,archived)
  SELECT seq,id,blob,role,name,archived FROM assets;
DROP TABLE assets;
ALTER TABLE assets_new RENAME TO assets;
CREATE INDEX library_assets ON assets(seq) WHERE role <> 'output';

CREATE TABLE asset_tags (
  asset TEXT NOT NULL REFERENCES assets(id),
  tag TEXT NOT NULL,
  PRIMARY KEY(asset, tag)
) STRICT;
PRAGMA user_version=6;
