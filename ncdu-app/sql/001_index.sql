-- 001_index.sql — the size index: one generation of one filesystem tree.
-- Add only: a migration that changes is a broken app (slop app status --migrations).

CREATE TABLE IF NOT EXISTS fs_gen (
  gen        INTEGER PRIMARY KEY,
  root       TEXT    NOT NULL,
  provider   TEXT    NOT NULL,              -- 'fake' | 'hostfs'
  spec_hash  TEXT,                          -- for the fake provider: the fixture identity
  started    INTEGER NOT NULL,
  finished   INTEGER,
  state      TEXT    NOT NULL DEFAULT 'running',  -- running | complete | failed
  cursor     TEXT,                          -- the walk's resume point
  walked     INTEGER NOT NULL DEFAULT 0,
  est_total  INTEGER,
  note       TEXT
);

-- one row per file, symlink or unreadable directory
CREATE TABLE IF NOT EXISTS fs_entries (
  gen      INTEGER NOT NULL,
  path     TEXT    NOT NULL,
  name     TEXT    NOT NULL,
  parent   TEXT    NOT NULL,
  ext      TEXT,
  kind     TEXT,          -- magic-derived kind: png, mp4, zip, text, symlink, dir, ...
  size     INTEGER NOT NULL,   -- apparent (st_size)
  alloc    INTEGER NOT NULL,   -- allocated (st_blocks*512)
  mtime    INTEGER NOT NULL,
  mode     INTEGER,
  dev      INTEGER,
  ino      INTEGER,
  nlink    INTEGER NOT NULL DEFAULT 1,
  link_key TEXT,          -- "dev:ino" when nlink > 1
  err      TEXT,          -- EACCES, ELOOP, ...
  PRIMARY KEY (gen, path)
);
CREATE INDEX IF NOT EXISTS fs_entries_parent ON fs_entries(gen, parent);
CREATE INDEX IF NOT EXISTS fs_entries_size   ON fs_entries(gen, size DESC);
CREATE INDEX IF NOT EXISTS fs_entries_ext    ON fs_entries(gen, ext);
CREATE INDEX IF NOT EXISTS fs_entries_link   ON fs_entries(gen, link_key);

-- one row per directory, with the rolled-up totals
CREATE TABLE IF NOT EXISTS fs_dirs (
  gen       INTEGER NOT NULL,
  path      TEXT    NOT NULL,
  name      TEXT    NOT NULL DEFAULT '',
  parent    TEXT,
  depth     INTEGER NOT NULL,
  bytes     INTEGER NOT NULL,
  alloc     INTEGER NOT NULL,
  nfiles    INTEGER NOT NULL,
  ndirs     INTEGER NOT NULL,
  dup_bytes INTEGER NOT NULL DEFAULT 0,
  scanned   INTEGER NOT NULL DEFAULT 1,   -- 0 not walked, 1 walked, 2 partial (errors)
  err       TEXT,
  PRIMARY KEY (gen, path)
);
CREATE INDEX IF NOT EXISTS fs_dirs_parent ON fs_dirs(gen, parent);
CREATE INDEX IF NOT EXISTS fs_dirs_bytes  ON fs_dirs(gen, bytes DESC);

-- an unreadable path, kept as data so the UI can say "not 0 bytes, unknown"
CREATE TABLE IF NOT EXISTS fs_errors (
  gen  INTEGER NOT NULL,
  path TEXT    NOT NULL,
  err  TEXT    NOT NULL,
  PRIMARY KEY (gen, path)
);
