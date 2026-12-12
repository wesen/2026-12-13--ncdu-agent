-- 002_results.sql — query results, keyed by IR + generation. Cached because the walk is
-- expensive; never the place for bytes (only counts, sizes, aggregates).

CREATE TABLE IF NOT EXISTS q_results (
  key   TEXT PRIMARY KEY,     -- hash(canonical(ir)) + '@' + gen
  body  TEXT NOT NULL,        -- JSON rows
  rows  INTEGER NOT NULL,
  at    INTEGER NOT NULL,
  ms    INTEGER NOT NULL,
  hits  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS q_results_at ON q_results(at);

-- named views: an IR plus its doc, referenced by tile specs as {"saved": "<id>"}
CREATE TABLE IF NOT EXISTS saved_views (
  id       TEXT PRIMARY KEY,
  title    TEXT,
  ir       TEXT NOT NULL,      -- canonical JSON
  doc      TEXT,               -- DocNode override, if the author attached one
  by       TEXT,
  at       INTEGER NOT NULL,
  runs     INTEGER NOT NULL DEFAULT 0
);
