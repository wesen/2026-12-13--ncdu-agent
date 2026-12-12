'use strict';
// helpers/db.js — a real SQLite database with the real migrations and the fake fixture.
// The query compiler is tested against the same schema the actor uses, so a schema drift
// fails a test instead of failing at deploy time.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { generate } = require('../../lib/fake.js');
const { buildIndex } = require('../../lib/index.js');

const SQL_DIR = path.join(__dirname, '..', '..', 'sql');
const MIGRATIONS = fs.readdirSync(SQL_DIR).filter((f) => f.endsWith('.sql')).sort();

function migrate(db) {
  for (const f of MIGRATIONS) db.exec(fs.readFileSync(path.join(SQL_DIR, f), 'utf8'));
}

function open() {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
}

function insertIndex(db, idx, gen, provider) {
  const now = 1000;
  db.prepare('INSERT INTO fs_gen(gen, root, provider, started, finished, state) VALUES (?,?,?,?,?,?)')
    .run(gen, idx.base, provider || 'fake', now, now + 10, 'complete');
  const insE = db.prepare(`INSERT INTO fs_entries
    (gen, path, name, parent, ext, kind, size, alloc, mtime, mode, dev, ino, nlink, link_key, err)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const e of idx.entries) {
    insE.run(gen, e.path, e.name, e.parent, e.ext || '', e.kind || '', e.size, e.alloc, e.mtime,
      e.mode || 0, e.dev || 1, e.ino || 0, e.nlink || 1, e.linkKey || null, e.err || null);
  }
  const insD = db.prepare(`INSERT INTO fs_dirs
    (gen, path, name, parent, depth, bytes, alloc, nfiles, ndirs, dup_bytes, scanned, err)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const d of idx.dirs) {
    insD.run(gen, d.path, d.name || d.path.slice(d.path.lastIndexOf('/') + 1), d.parent, d.depth, d.bytes, d.alloc,
      d.nfiles, d.ndirs, d.dupBytes, d.scanned, d.err || null);
  }
  db.prepare('DELETE FROM fs_errors WHERE gen = ?').run(gen);
  for (const e of idx.errors) db.prepare('INSERT INTO fs_errors(gen, path, err) VALUES (?,?,?)').run(gen, e.path, e.err);
}

// a small `sql.all/one` facade shaped like slop's use('sql')
function sqlApi(db) {
  const st = (q) => db.prepare(q);
  return {
    all(q, ...params) { return st(q).all(...params); },
    one(q, ...params) { return st(q).get(...params); },
    run(q, ...params) { return st(q).run(...params); },
  };
}

function fixture(spec, gen = 1) {
  const db = open();
  const idx = buildIndex(generate(spec));
  insertIndex(db, idx, gen || 1);
  return { db, idx, sql: sqlApi(db), gen: gen || 1 };
}

module.exports = { open, migrate, insertIndex, sqlApi, fixture, MIGRATIONS };
