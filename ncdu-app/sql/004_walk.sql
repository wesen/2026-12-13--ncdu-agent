-- Each directory is queued once per generation. Preserve depth for rollup.
CREATE TABLE fs_work (
  gen INTEGER NOT NULL,
  path TEXT NOT NULL,
  depth INTEGER NOT NULL,
  cursor TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (gen, path)
);
CREATE INDEX fs_pending ON fs_work(gen, done, depth DESC, path);
CREATE INDEX fs_owner ON fs_entries(gen, link_key, path);
