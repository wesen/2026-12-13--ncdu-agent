-- Walk state is obsolete. Keep published generations and their indexes.
DROP TABLE IF EXISTS fs_work;
DROP INDEX IF EXISTS fs_owner;
UPDATE fs_gen SET state='cancelled',note='retired' WHERE state='running' AND provider<>'fake';

CREATE TABLE uploads (
  id TEXT PRIMARY KEY,
  gen INTEGER NOT NULL UNIQUE,
  source TEXT NOT NULL,
  next INTEGER NOT NULL DEFAULT 0,
  files INTEGER NOT NULL DEFAULT 0,
  dirs INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX uploads_source ON uploads(source, gen DESC);
CREATE TABLE upload_receipts (
  gen INTEGER NOT NULL,
  batch INTEGER NOT NULL,
  digest TEXT NOT NULL,
  PRIMARY KEY(gen, batch)
);
