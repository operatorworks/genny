-- Fresh roots only. Store refuses to upgrade existing snapshot formats.
DROP TABLE batch_inputs;
CREATE TABLE batch_inputs (
  batch TEXT NOT NULL REFERENCES batches(id),
  ordinal INTEGER NOT NULL,
  role TEXT NOT NULL,
  asset TEXT REFERENCES assets(id),
  prepared_hash TEXT NOT NULL REFERENCES blobs(hash),
  CHECK ((role = 'board') = (asset IS NULL)),
  PRIMARY KEY (batch, ordinal)
) STRICT;
PRAGMA user_version=4;
