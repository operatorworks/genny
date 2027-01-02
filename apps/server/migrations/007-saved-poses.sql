CREATE TABLE saved_poses (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  archived INTEGER NOT NULL CHECK (archived IN (0, 1)),
  scene TEXT NOT NULL CHECK (json_valid(scene))
) STRICT;
PRAGMA user_version=7;
