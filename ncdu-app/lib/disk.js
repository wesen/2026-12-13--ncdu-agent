// Private store only. One alarm starts the scan. Each async I/O resumes in a new turn.
'use strict';
const query = require('./query.js');
const ir = require('./ir.js');
const { queryBudgetMs } = require('./workbench.js');
const base = '/demo';
// Match the existing actor's insert slice for the two SQL-only phases.
const batch = 200;

function scanner(sql, alarm, disk, time) {
  function latest() {
    return sql.one('SELECT * FROM fs_gen ORDER BY gen DESC LIMIT 1');
  }
  function current() {
    const r = sql.one(
      "SELECT gen FROM fs_gen WHERE state='complete' ORDER BY gen DESC LIMIT 1",
    );
    return r ? r.gen : 0;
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
      provider: 'hostfs',
      available: !!disk,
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
  function schedule(ctx, gen) {
    alarm.at(ctx.now + 1, 'scan.step', { gen: gen });
  }
  function directory(gen, path, parent, name, depth) {
    sql.run(
      'INSERT OR IGNORE INTO fs_dirs(gen,path,parent,name,depth,bytes,alloc,nfiles,ndirs,dup_bytes) VALUES(?,?,?,?,?,0,0,0,0,0)',
      gen,
      path,
      parent,
      name,
      depth,
    );
    sql.run(
      'INSERT OR IGNORE INTO fs_work(gen,path,depth) VALUES(?,?,?)',
      gen,
      path,
      depth,
    );
  }
  function start(ctx) {
    const old = latest();
    if (!disk) throw new Error('hostfs grant unavailable');
    if (old && old.state === 'running')
      throw new Error('cancel the active scan first');
    const gen = old ? old.gen + 1 : 1;
    sql.run(
      "INSERT INTO fs_gen(gen,root,provider,started,state,note) VALUES(?,?,'hostfs',?,'running','walk')",
      gen,
      base,
      ctx.now,
    );
    directory(gen, base, null, base.slice(1), 0);
    schedule(ctx, gen);
    return status();
  }
  function cancel(ctx, gen) {
    sql.run(
      "UPDATE fs_gen SET state='cancelled',finished=? WHERE gen=? AND state='running'",
      ctx.now,
      gen,
    );
    return status();
  }
  function pending(gen) {
    return sql.one(
      'SELECT * FROM fs_work WHERE gen=? AND done=0 ORDER BY depth DESC,path LIMIT 1',
      gen,
    );
  }
  function partial(gen, dir, path) {
    sql.run(
      "INSERT OR REPLACE INTO fs_errors(gen,path,err) VALUES(?,?,'inaccessible')",
      gen,
      path,
    );
    sql.run(
      "UPDATE fs_dirs SET scanned=2,err='partial' WHERE gen=? AND path=?",
      gen,
      dir,
    );
  }
  async function walk(ctx, gen, d) {
    let page, problem;
    try {
      page = await disk.walk(d.path.slice(base.length + 1) || '.', d.cursor);
    } catch (e) {
      problem = e;
    }

    // A cancelled or superseded generation must never re-arm the named alarm.
    const g = latest(),
      expected = pending(gen);
    if (
      g.gen !== gen ||
      g.state !== 'running' ||
      !expected ||
      expected.path !== d.path ||
      expected.cursor !== d.cursor
    )
      return;
    if (problem) {
      if (
        d.path === base ||
        String(problem.message).indexOf('cannot enumerate directory') < 0
      ) {
        sql.run(
          "UPDATE fs_gen SET state='failed',note='walk interrupted',finished=? WHERE gen=?",
          ctx.now,
          gen,
        );
        return;
      }
      partial(gen, d.path, d.path);
      page = { entries: [], next: '' };
    }
    // Deliberate omissions affect coverage without recording any hidden name.
    if (page.excluded)
      sql.run(
        "UPDATE fs_dirs SET scanned=2,err='partial' WHERE gen=? AND path=?",
        gen,
        d.path,
      );
    for (const e of page.entries) {
      const path = d.path + '/' + e.name;
      if (e.kind === 'dir') {
        directory(gen, path, d.path, e.name, d.depth + 1);
        continue;
      }
      if (e.err) partial(gen, d.path, path);
      const dot = e.name.lastIndexOf('.');
      const ext = dot > 0 ? e.name.slice(dot + 1).toLowerCase() : '';
      sql.run(
        'INSERT OR REPLACE INTO fs_entries(gen,path,name,parent,ext,kind,size,alloc,mtime,nlink,link_key,err) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        gen,
        path,
        e.name,
        d.path,
        ext,
        e.kind,
        e.size,
        e.alloc,
        e.mtime,
        e.nlink,
        e.linkKey || null,
        e.err || null,
      );
    }
    sql.run(
      'UPDATE fs_work SET done=?,cursor=? WHERE gen=? AND path=?',
      page.next ? 0 : 1,
      page.next,
      gen,
      d.path,
    );
    sql.run(
      'UPDATE fs_gen SET walked=walked+? WHERE gen=?',
      page.entries.length,
      gen,
    );
  }

  function account(g) {
    const rows = sql.all(
      'SELECT e.path,e.parent,e.size,e.alloc,e.link_key IS NOT NULL AND EXISTS ' +
        '(SELECT 1 FROM fs_entries f WHERE f.gen=e.gen AND f.link_key=e.link_key AND f.path<e.path) AS dup ' +
        'FROM fs_entries e WHERE e.gen=? AND e.path>? ORDER BY e.path LIMIT ?',
      g.gen,
      g.cursor || '',
      batch,
    );
    for (const f of rows) {
      sql.run(
        'UPDATE fs_dirs SET nfiles=nfiles+1,bytes=bytes+?,alloc=alloc+?,dup_bytes=dup_bytes+? WHERE gen=? AND path=?',
        f.dup ? 0 : f.size,
        f.dup ? 0 : f.alloc,
        f.dup ? f.alloc : 0,
        g.gen,
        f.parent,
      );
    }
    if (rows.length)
      sql.run(
        'UPDATE fs_gen SET cursor=? WHERE gen=?',
        rows[rows.length - 1].path,
        g.gen,
      );
    else
      sql.run("UPDATE fs_gen SET note='rollup',cursor=NULL WHERE gen=?", g.gen);
  }

  function rollup(ctx, gen) {
    const rows = sql.all(
      'SELECT path FROM fs_work WHERE gen=? AND done=1 ORDER BY depth DESC,path LIMIT ?',
      gen,
      batch,
    );
    for (const row of rows) {
      // Read after earlier children in this batch have updated their parents.
      const d = sql.one(
        'SELECT * FROM fs_dirs WHERE gen=? AND path=?',
        gen,
        row.path,
      );
      if (!Number.isSafeInteger(d.bytes) || !Number.isSafeInteger(d.alloc)) {
        sql.run(
          "UPDATE fs_gen SET state='failed',note='unsafe total',finished=? WHERE gen=?",
          ctx.now,
          gen,
        );
        return;
      }
      sql.run('DELETE FROM fs_work WHERE gen=? AND path=?', gen, d.path);
      if (!d.parent) {
        sql.run(
          "UPDATE fs_gen SET state='complete',note='published',finished=? WHERE gen=?",
          ctx.now,
          gen,
        );
        return;
      }
      sql.run(
        'UPDATE fs_dirs SET bytes=bytes+?,alloc=alloc+?,nfiles=nfiles+?,ndirs=ndirs+?,dup_bytes=dup_bytes+?,scanned=max(scanned,?) WHERE gen=? AND path=?',
        d.bytes,
        d.alloc,
        d.nfiles,
        d.ndirs + 1,
        d.dup_bytes,
        d.scanned,
        gen,
        d.parent,
      );
    }
  }
  async function step(ctx, data) {
    // Slop polls alarms once a second. Disk I/O already yields the transaction.
    // Yield explicitly between SQL batches so cancellation can run there too.
    while (true) {
      const g = latest();
      if (!g || g.gen !== data.gen || g.state !== 'running') return;
      if (g.note === 'walk') {
        const d = pending(g.gen);
        if (d) {
          await walk(ctx, g.gen, d);
          continue;
        }
        sql.run("UPDATE fs_gen SET note='account' WHERE gen=?", g.gen);
      } else if (g.note === 'account') account(g);
      else rollup(ctx, g.gen);
      await time.sleep(0);
    }
  }
  function prepare(n) {
    const gen = current();
    if (!gen) {
      const job = latest();
      if (job && job.state === 'running')
        throw new Error('The first scan is running. Wait for it to finish before querying files.');
      throw new Error('scan a directory first');
    }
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
      rows,
      total: ex.matched,
      explain: ex,
      cached: false,
      ms: Date.now() - startTime,
    };
  }
  return { start, status, cancel, step, current, run, explain, validate };
}
module.exports = { scanner };
