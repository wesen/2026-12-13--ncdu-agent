-- 003_findings.sql — what the bytes say (validity), and what we propose to do about them.

-- one row per check per path; costs are recorded so explain() can be honest
CREATE TABLE IF NOT EXISTS findings (
  gen        INTEGER NOT NULL,
  path       TEXT    NOT NULL,
  check_id   TEXT    NOT NULL,        -- magic | truncated | trailer | hash | eof | encoding  ("check" is reserved)
  ok         INTEGER NOT NULL,
  verdict    TEXT    NOT NULL,        -- ok | suspicious | broken | unknown
  reason     TEXT,
  bytes_read INTEGER NOT NULL DEFAULT 0,
  cost_ms    INTEGER NOT NULL DEFAULT 0,
  at         INTEGER NOT NULL,
  PRIMARY KEY (gen, path, check_id)
);
CREATE INDEX IF NOT EXISTS findings_verdict ON findings(gen, verdict);

-- a proposed mutation and its approval token; apply() checks `expect` against the world
CREATE TABLE IF NOT EXISTS plans (
  token     TEXT PRIMARY KEY,
  op        TEXT NOT NULL,            -- trash | tag | quarantine | forget
  ir        TEXT NOT NULL,
  expect    TEXT,                     -- {paths, bytes}
  state     TEXT NOT NULL DEFAULT 'open',   -- open | applied | refused | expired
  by        TEXT,
  at        INTEGER NOT NULL,
  applied   INTEGER,
  result    TEXT
);
CREATE INDEX IF NOT EXISTS plans_at ON plans(at);

-- the mutation audit: one row per applied change, replayable and readable
CREATE TABLE IF NOT EXISTS mutations (
  id     TEXT PRIMARY KEY,
  token  TEXT,
  op     TEXT NOT NULL,
  path   TEXT,
  bytes  INTEGER,
  by     TEXT,
  at     INTEGER NOT NULL,
  note   TEXT
);
