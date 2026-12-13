'use strict';
const query = require('./query.js');
const ir = require('./ir.js');
const { queryBudgetMs } = require('./workbench.js');
const base = '/demo';
function index(sql) {
  function latest() {
    return sql.one('SELECT * FROM fs_gen ORDER BY gen DESC LIMIT 1');
  }
  function current(snapshot) {
    if (!snapshot) {
      return sql.one("SELECT coalesce(max(gen),0) AS gen FROM fs_gen WHERE state='complete'").gen;
    }
    const g = sql.one("SELECT u.gen FROM uploads u JOIN fs_gen g ON g.gen=u.gen WHERE g.state='complete' AND u.source=? AND (? IS NULL OR u.gen=?) ORDER BY u.gen DESC LIMIT 1",
      snapshot.source, snapshot.gen ?? null, snapshot.gen ?? null);
    if (!g) throw new Error('No completed snapshot for this source');
    return g.gen;
  }
  function sourceOf(gen) {
    const u = sql.one('SELECT source FROM uploads WHERE gen=?', gen);
    return u ? u.source : null;
  }
  function snapshots() {
    return sql.all("SELECT u.source,u.gen,g.finished,u.files,u.dirs,u.errors FROM uploads u JOIN fs_gen g ON g.gen=u.gen WHERE g.state='complete' ORDER BY u.gen DESC");
  }
  function status() {
    const g = latest(),
      id = current();
    const root = sql.one(
      'SELECT * FROM fs_dirs WHERE gen=? AND path=?',
      id,
      base,
    );
    return {
      provider: 'upload',
      available: true,
      source: sourceOf(id),
      root: base,
      gen: g ? g.gen : 0,
      current: id,
      state: g ? g.state : 'idle',
      phase: g && g.note,
      walked: g ? g.walked : 0,
      totals: root,
      files: root ? root.nfiles : 0,
      dirs: root ? root.ndirs + 1 : 0,
      bytes: root ? root.bytes : 0,
    };
  }
  function prepare(n) {
    const gen = current(n.snapshot);
    if (!gen) throw new Error('Publish a disk-scan archive first');
    // Bound depth before the generic validator follows the source chain.
    let depth = 0;
    for (let x = n; x; x = x.of) {
      if (
        ++depth > 25 ||
        (['files', 'dirs', 'tree'].includes(x.op) && x.of) ||
        x.op === 'whereJs' ||
        (x.op === 'groupBy' && !['ext', 'kind', 'parent'].includes(x.key)) ||
        (x.op === 'limit' && !Number.isInteger(x.n))
      )
        throw new Error('only declarative queries are available');
    }
    const errors = ir.validate(n);
    if (errors.length) throw new Error(errors.join(', '));
    const p = query.plan(n, gen);
    if (!p.sql || p.ops.length)
      throw new Error('only SQL operations are available');
    return { gen, p };
  }
  function validate(n) {
    prepare(n);
    return [];
  }
  function describe(n, gen) {
    let source = n;
    while (source.of) source = source.of;
    const totals = sql.one(
      'SELECT nfiles,ndirs,scanned FROM fs_dirs WHERE gen=? AND path=?',
      gen,
      source.op === 'files' ? base : source.path,
    );
    const count = totals
      ? source.op === 'dirs'
        ? totals.ndirs + 1
        : totals.nfiles
      : null;
    const ex = query.explain(sql, gen, n, count);
    if (n.activity) ex.plan.push('read oldest mtime and newest path/mtime per returned directory');
    return Object.assign(ex, {
      gen,
      source: sourceOf(gen),
      partial: totals ? totals.scanned === 2 : null,
      cache: 'none',
    });
  }
  function explain(n) {
    return describe(n, prepare(n).gen);
  }
  // A projection over the returned page, never a filter or an ordering key.
  // Use the same literal prefix interval as tree(). The second ordering
  // term gives a stable representative when build outputs share a timestamp.
  function addActivity(gen, row) {
    const scope = " FROM fs_entries WHERE gen=? AND path>=? AND path<? AND kind<>'dir'";
    const start = row.path + '/', end = row.path + '0';
    const oldest = sql.one('SELECT min(mtime) AS t' + scope, gen, start, end);
    const newest = sql.one('SELECT mtime,path' + scope + ' ORDER BY mtime DESC,path LIMIT 1', gen, start, end);
    row.oldestFileMtime = oldest.t;
    row.newestFileMtime = newest ? newest.mtime : null;
    row.newestFilePath = newest ? newest.path : null;
  }
  function run(n) {
    const startTime = Date.now();
    const { gen, p } = prepare(n);
    const rows = sql.all.apply(
      sql,
      ['SELECT * FROM (' + p.sql.sql + ') LIMIT 5000'].concat(p.sql.params),
    );
    if (n.activity) {
      for (const row of rows) {
        if (Date.now() - startTime > queryBudgetMs)
          throw new Error('Activity exceeded the query budget. Narrow the directory query or lower its limit.');
        addActivity(gen, row);
      }
    }
    const ex = describe(n, gen);
    return {
      gen,
      source: ex.source,
      rows,
      total: ex.matched,
      explain: ex,
      cached: false,
      ms: Date.now() - startTime,
    };
  }
  return { status, snapshots, current, run, explain, validate };
}
module.exports = { index };
