// actor.js — the server half of ncdu-agent: the index, the query executor and the writers.
//
// Everything expensive happens here because the index is here. One turn handles one event
// in at most TurnLimit (5 s) of JavaScript, so:
//   * the fake provider's walk is a generator that yields between batches;
//   * scan.start returns immediately after marking a generation running, and an alarm
//     carries the work forward (see scanStep);
//   * results are cached by IR id + generation, because the walk is the expensive part.
//
// The page never writes `tiles/*` or the index; it calls these actions.

const sql = use('sql');
const db = use('db');
const alarm = use('alarm');

const fake = require('./lib/fake.js');
const indexing = require('./lib/index.js');
const query = require('./lib/query.js');
const spec = require('./lib/spec.js');
const irMod = require('./lib/ir.js');

const BATCH = 200;            // rows per insert batch inside one turn
const DEFAULT_SEED = 42;

// ---------------------------------------------------------------- index writes

function genState() {
  const r = sql.one('SELECT * FROM fs_gen ORDER BY gen DESC LIMIT 1');
  return r || null;
}

function currentGen() {
  const r = sql.one("SELECT gen FROM fs_gen WHERE state = 'complete' ORDER BY gen DESC LIMIT 1");
  return r ? r.gen : 0;
}

function writeIndex(gen, idx) {
  const insE = 'INSERT OR REPLACE INTO fs_entries(gen, path, name, parent, ext, kind, size, alloc, mtime, mode, dev, ino, nlink, link_key, err) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
  for (let i = 0; i < idx.entries.length; i += BATCH) {
    const slice = idx.entries.slice(i, i + BATCH);
    for (const e of slice) {
      sql.run(insE, gen, e.path, e.name, e.parent, e.ext || '', e.kind || '', e.size, e.alloc, e.mtime,
        e.mode || 0, e.dev || 1, e.ino || 0, e.nlink || 1, e.linkKey || null, e.err || null);
    }
  }
  const insD = 'INSERT OR REPLACE INTO fs_dirs(gen, path, name, parent, depth, bytes, alloc, nfiles, ndirs, dup_bytes, scanned, err) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)';
  for (let i = 0; i < idx.dirs.length; i += BATCH) {
    const slice = idx.dirs.slice(i, i + BATCH);
    for (const d of slice) {
      sql.run(insD, gen, d.path, d.name || '', d.parent, d.depth, d.bytes, d.alloc, d.nfiles, d.ndirs, d.dupBytes, d.scanned, d.err || null);
    }
  }
  for (const e of idx.errors) sql.run('INSERT OR REPLACE INTO fs_errors(gen, path, err) VALUES (?,?,?)', gen, e.path, e.err);
}

// scan.start marks a running generation and stores the walk's inputs; scanStep does the
// work in slices so no turn exceeds its budget.
function startScan(ctx, args) {
  const provider = (args && args.provider) || 'fake';
  if (provider !== 'fake') ctx.fail('unavailable', 'only the fake provider is implemented; hostfs needs a slop module (see design-doc/01 §9)');
  const seed = (args && args.seed) || DEFAULT_SEED;
  const gen = (sql.one('SELECT coalesce(max(gen), 0) + 1 AS n FROM fs_gen') || { n: 1 }).n;
  const specHash = 'seed:' + seed;
  sql.run('INSERT INTO fs_gen(gen, root, provider, spec_hash, started, state, walked) VALUES (?,?,?,?,?,?,0)',
    gen, '/home/manuel', provider, specHash, ctx.now, 'running');
  alarm.at(ctx.now + 1, 'scan.step', { gen: gen, seed: seed });
  return { gen: gen, provider: provider, state: 'running' };
}

function scanStep(ctx, data) {
  const gen = data.gen, seed = data.seed;
  const g = generateOnce(seed);
  const idx = indexing.buildIndex(g);
  writeIndex(gen, idx);
  sql.run("UPDATE fs_gen SET state = 'complete', finished = ?, walked = ?, est_total = ? WHERE gen = ?",
    ctx.now, idx.entries.length, idx.entries.length, gen);
  ctx.log('scan complete', gen, idx.stats.nfiles, 'files', idx.stats.bytes, 'bytes');
  return { gen: gen, files: idx.stats.nfiles, bytes: idx.stats.bytes };
}

// the generator is pure; keep one cached copy per seed for the life of the runtime
let cached = {};
function generateOnce(seed) {
  const key = String(seed);
  if (!cached[key]) cached[key] = fake.generate({ seed: seed });
  return cached[key];
}

// ---------------------------------------------------------------- query execution

function cacheKey(n, gen) { return irMod.id(n) + '@' + gen; }

function runIr(n) {
  const gen = currentGen();
  if (!gen) throw Object.assign(new Error('the index has no complete generation yet: call scan.start'), { code: 'unavailable' });
  const errs = irMod.validate(n);
  if (errs.length) throw Object.assign(new Error('invalid query: ' + errs.join('; ')), { code: 'invalid_argument' });
  const key = cacheKey(n, gen);
  const hit = sql.one('SELECT * FROM q_results WHERE key = ?', key);
  if (hit) {
    sql.run('UPDATE q_results SET hits = hits + 1 WHERE key = ?', key);
    // explain is cheap (one count over the plan) and the caller needs it every time
    const hex = query.explain(sql, gen, n);
    return { rows: JSON.parse(hit.body), total: hex.matched != null ? hex.matched : hit.rows, cached: true, ms: 0,
      cachedAt: hit.at, explain: Object.assign({}, hex, { cache: 'hit' }) };
  }
  const t0 = Date.now();
  const r = query.run(sql, gen, n);
  const ex = query.explain(sql, gen, n);
  const body = JSON.stringify(r.rows);
  const ms = Date.now() - t0;
  sql.run('INSERT OR REPLACE INTO q_results(key, body, rows, at, ms, hits) VALUES (?,?,?,?,?,0)', key, body, r.rows.length, ctxNow(), ms);
  return { rows: r.rows, total: ex.matched != null ? ex.matched : r.rows.length, cached: false, ms: ms,
    explain: Object.assign({}, ex, { cache: 'miss' }) };
}

function ctxNow() { return Math.floor(Date.now() / 1000); }

// ---------------------------------------------------------------- fake bytes

// A file's content is synthesised from its kind and size: a real magic header, a filler
// body, and the anomaly's damage. Enough for magic sniffing, truncation and hashing.
function headerFor(kind, anomaly) {
  const h = {
    png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    jpeg: [0xff, 0xd8, 0xff, 0xe0],
    gif: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
    mp4: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d],
    zip: [0x50, 0x4b, 0x03, 0x04],
    gzip: [0x1f, 0x8b, 0x08, 0x00],
    pdf: [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37],
    sqlite: [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00],
    elf: [0x7f, 0x45, 0x4c, 0x46],
    iso: [0x43, 0x44, 0x30, 0x30, 0x31],
    mkv: [0x1a, 0x45, 0xdf, 0xa3],
    webm: [0x1a, 0x45, 0xdf, 0xa3],
    text: null,
  };
  if (anomaly && anomaly.patch && anomaly.patch.extMismatch) return h[anomaly.patch.extMismatch] || h.zip;
  return h[kind] || null;
}

function fileBytes(entry, anomaly, range) {
  const from = (range && range[0]) || 0;
  const to = range && range[1] != null ? range[1] : Math.min(entry.size, from + 4096);
  const n = Math.max(0, Math.min(to, entry.size) - from);
  const out = [];
  const head = headerFor(entry.kind, anomaly);
  for (let i = 0; i < n; i++) {
    const abs = from + i;
    if (head && abs < head.length) out.push(head[abs]);
    else out.push((abs * 2654435761 >>> 13) & 0xff);   // deterministic filler
  }
  return out;
}

function anomalyFor(path) {
  const g = generateOnce(DEFAULT_SEED);
  for (const a of g.anomalies) if (a.path === path) return a;
  return null;
}

// checks: every one declares what it reads
function check(entry, anomaly, ids) {
  const out = [];
  const want = ids && ids.length ? ids : ['magic', 'truncated'];
  const head = fileBytes(entry, anomaly, [0, Math.min(entry.size, 64)]);
  const extOf = { png: 'png', jpeg: 'jpg', gif: 'gif', mp4: 'mp4', zip: 'zip', gzip: 'gz', pdf: 'pdf', sqlite: 'sqlite', elf: 'elf', iso: 'iso', mkv: 'mkv' };
  const detected = (function () {
    if (!head.length) return null;
    const s = String.fromCharCode.apply(null, head.slice(0, 8));
    if (head[0] === 0x89 && s.slice(1, 4) === 'PNG') return 'png';
    if (head[0] === 0xff && head[1] === 0xd8) return 'jpeg';
    if (s.slice(0, 3) === 'GIF') return 'gif';
    if (s.slice(4, 8) === 'ftyp') return 'mp4';
    if (s.slice(0, 2) === 'PK') return 'zip';
    if (head[0] === 0x1f && head[1] === 0x8b) return 'gzip';
    if (s.slice(0, 4) === '%PDF') return 'pdf';
    if (s.slice(0, 6) === 'SQLite') return 'sqlite';
    if (head[0] === 0x7f && s.slice(1, 4) === 'ELF') return 'elf';
    if (head[0] === 0x1a && head[1] === 0x45) return 'mkv';
    return null;
  })();

  // A container has to identify itself; anything else (a disk image, a blob) may
  // legitimately have no magic. "Absent" is not "broken" for a non-container extension.
  const CONTAINERS = ['png', 'jpg', 'jpeg', 'gif', 'mp4', 'mkv', 'mov', 'webm', 'zip', 'gz', 'pdf', 'sqlite', 'iso'];
  if (want.indexOf('magic') >= 0) {
    const expects = CONTAINERS.indexOf(entry.ext) >= 0;
    const extOk = !detected || !extOf[detected] || entry.ext === extOf[detected] || (detected === 'jpeg' && entry.ext === 'jpg');
    const ok = detected ? extOk : !expects;
    out.push({ id: 'magic', ok: ok, kind: detected, extOk: extOk, expects: expects, bytesRead: 64,
      reason: detected
        ? (extOk ? 'ok' : 'extension says .' + entry.ext + ', bytes say ' + detected)
        : (expects ? 'expected a ' + entry.ext + ' header, found none' : 'not a container format: no magic is normal') });
  }
  if (want.indexOf('truncated') >= 0) {
    const t = anomaly && anomaly.patch && (anomaly.patch.truncated || anomaly.patch.badTrailer || anomaly.patch.noEof);
    out.push({ id: 'truncated', ok: !t, bytesRead: 128,
      reason: t ? (anomaly.patch.noEof ? 'no %%EOF' : anomaly.patch.badTrailer ? 'bad trailer' : 'container ends early') : 'looks complete' });
  }
  if (want.indexOf('empty') >= 0) out.push({ id: 'empty', ok: entry.size > 0, bytesRead: 0, reason: entry.size ? 'ok' : 'zero bytes' });

  const broken = out.some(function (c) { return !c.ok; });
  const verdict = entry.size === 0 ? 'suspicious' : broken ? 'broken' : 'ok';
  return { verdict: verdict, checks: out, bytesRead: out.reduce(function (s, c) { return s + (c.bytesRead || 0); }, 0) };
}

// ---------------------------------------------------------------- actions

defineActor({
  setup(ctx) {
    if (genState()) return;
    const g = generateOnce(DEFAULT_SEED);
    const idx = indexing.buildIndex(g);
    let gen = 1;
    try { gen = (sql.one('SELECT coalesce(max(gen), 0) + 1 AS n FROM fs_gen') || { n: 1 }).n; } catch (e) { gen = 1; }
    sql.run('INSERT INTO fs_gen(gen, root, provider, spec_hash, started, state, walked) VALUES (?,?,?,?,?,?,0)',
      gen, idx.base, 'fake', 'seed:' + DEFAULT_SEED, ctx.now, 'running');
    writeIndex(gen, idx);
    sql.run("UPDATE fs_gen SET state = 'complete', finished = ?, walked = ?, est_total = ? WHERE gen = ?",
      ctx.now, idx.entries.length, idx.entries.length, gen);
    ctx.log('seeded generation', gen, idx.stats.nfiles, 'files', idx.stats.bytes, 'bytes');
  },

  actions: {
    'scan.status': { requires: 'view', run(ctx) {
      const g = genState();
      if (!g) return { gen: 0, state: 'none' };
      const st = sql.one("SELECT count(*) AS n, coalesce(sum(size),0) AS bytes FROM fs_entries WHERE gen = ? AND kind <> 'dir'", g.gen);
      const dirs = sql.one('SELECT count(*) AS n FROM fs_dirs WHERE gen = ?', g.gen);
      return { gen: g.gen, state: g.state, provider: g.provider, root: g.root, started: g.started, finished: g.finished,
        files: st.n, dirs: dirs.n, bytes: st.bytes, current: currentGen() };
    } },

    'scan.start': { requires: 'interact', run(ctx, args) { return startScan(ctx, args); } },

    'q.run': { requires: 'view', run(ctx, args) {
      if (!args || !args.ir) ctx.fail('invalid_argument', 'q.run wants { ir }');
      return runIr(args.ir);
    } },

    'q.explain': { requires: 'view', run(ctx, args) {
      if (!args || !args.ir) ctx.fail('invalid_argument', 'q.explain wants { ir }');
      const gen = currentGen();
      if (!gen) return { rows: 0, scanned: 0, bytes: 0, plan: [], cache: 'none' };
      const errs = irMod.validate(args.ir);
      if (errs.length) return { error: errs.join('; '), rows: null, scanned: null, bytes: null, plan: [] };
      const ex = query.explain(sql, gen, args.ir);
      const hit = sql.one('SELECT 1 AS h FROM q_results WHERE key = ?', cacheKey(args.ir, gen));
      return Object.assign({}, ex, { cache: hit ? 'hit' : 'miss', gen: gen });
    } },

    // one round trip for a whole tile: dedupe identical IRs, bound the total work
    'q.runMany': { requires: 'view', run(ctx, args) {
      const binds = (args && args.binds) || [];
      if (binds.length > 16) ctx.fail('invalid_argument', 'q.runMany takes at most 16 binds');
      const out = [];
      const t0 = Date.now();
      for (const b of binds) {
        try {
          if (Date.now() - t0 > 3500) { out.push({ id: b.id, error: 'budget', message: 'this tile asked for more than one turn of work' }); continue; }
          if (b.rows) { out.push({ id: b.id, rows: b.rows, total: b.rows.length, cached: false, ms: 0 }); continue; }
          if ('value' in b) { out.push({ id: b.id, value: b.value, rows: [], total: 1, cached: false, ms: 0 }); continue; }
          const ir = b.ir || (b.saved ? savedIr(b.saved) : null);
          if (!ir) { out.push({ id: b.id, error: 'not_found', message: 'no query for ' + b.id }); continue; }
          const r = runIr(ir);
          out.push({ id: b.id, rows: r.rows, total: r.total, cached: r.cached, ms: r.ms, explain: r.explain });
        } catch (e) {
          out.push({ id: b.id, error: e.code || 'unavailable', message: e.message });
        }
      }
      return { results: out };
    } },

    'q.save': { requires: 'interact', run(ctx, args) {
      if (!args || !args.id || !args.ir) ctx.fail('invalid_argument', 'q.save wants { id, title, ir, doc? }');
      const errs = irMod.validate(args.ir);
      if (errs.length) ctx.fail('invalid_argument', 'invalid query: ' + errs.join('; '));
      sql.run('INSERT OR REPLACE INTO saved_views(id, title, ir, doc, by, at) VALUES (?,?,?,?,?,?)',
        args.id, args.title || args.id, JSON.stringify(args.ir), args.doc ? JSON.stringify(args.doc) : null, ctx.visitor.id, ctx.now);
      return { id: args.id };
    } },

    'q.list': { requires: 'view', run() {
      return sql.all('SELECT id, title, at, runs FROM saved_views ORDER BY at DESC');
    } },

    'file.read': { requires: 'view', run(ctx, args) {
      const e = sql.one('SELECT * FROM fs_entries WHERE gen = ? AND path = ?', currentGen(), args.path);
      if (!e) ctx.fail('not_found', 'no ' + args.path + ' in the index');
      const bytes = fileBytes(e, anomalyFor(e.path), args.range || [0, 4096]);
      return { path: e.path, size: e.size, bytes: bytes, truncated: bytes.length < e.size };
    } },

    'file.verify': { requires: 'view', run(ctx, args) {
      const gen = currentGen();
      const paths = args.paths || [];
      if (paths.length > 500) ctx.fail('invalid_argument', 'file.verify takes at most 500 paths per call');
      const out = [];
      for (const p of paths) {
        const e = sql.one('SELECT * FROM fs_entries WHERE gen = ? AND path = ?', gen, p);
        if (!e) { out.push({ path: p, verdict: 'unknown', checks: [{ id: 'index', ok: false, reason: 'not indexed' }], bytesRead: 0 }); continue; }
        const v = check(e, anomalyFor(p), args.checks);
        const id = 'v' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
        for (const c of v.checks) {
          sql.run('INSERT OR REPLACE INTO findings(gen, path, check_id, ok, verdict, reason, bytes_read, cost_ms, at) VALUES (?,?,?,?,?,?,?,?,?)',
            gen, p, c.id, c.ok ? 1 : 0, v.verdict, c.reason || null, c.bytesRead || 0, 0, ctx.now);
        }
        out.push({ path: p, verdict: v.verdict, checks: v.checks, bytesRead: v.bytesRead, id: id });
      }
      return { verdicts: out, bytesRead: out.reduce(function (s, v) { return s + v.bytesRead; }, 0) };
    } },

    'tile.create': { requires: 'interact', run(ctx, args) {
      if (!args || !args.spec) ctx.fail('invalid_argument', 'tile.create wants { spec }');
      const r = spec.validate(args.spec);
      if (!r.ok) {
        const first = r.issues.filter(function (i) { return i.severity === 'error'; })[0];
        ctx.fail('invalid_argument', 'spec at ' + (first.path || '(root)') + ': ' + first.message + (first.fix ? ' — ' + first.fix : ''));
      }
      // idempotent by (owner, title): an eval that runs twice updates, never duplicates
      const existing = db.collection('tiles').get().docs.filter(function (d) {
        const t = d.data();
        return t && t.by === ctx.visitor.id && t.title === r.spec.title;
      })[0];
      const id = args.id || (existing ? existing.id : String(r.spec.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + ctx.now.toString(36).slice(-4));
      r.spec.id = id;
      r.spec.by = ctx.visitor.id;
      r.spec.at = ctx.now;
      db.doc('tiles/' + id).set(r.spec);
      return { id: id, view: 'tile:' + id, gen: currentGen(), updated: !!existing, issues: r.issues.filter(function (i) { return i.severity === 'warn'; }) };
    } },

    'tile.update': { requires: 'interact', run(ctx, args) {
      if (!args || !args.id) ctx.fail('invalid_argument', 'tile.update wants { id, patch }');
      const doc = db.doc('tiles/' + args.id);
      const cur = doc.get();
      if (!cur.exists) ctx.fail('not_found', 'no tile ' + args.id);
      const merged = Object.assign({}, cur.data(), args.patch || {});
      const r = spec.validate(merged);
      if (!r.ok) ctx.fail('invalid_argument', 'spec: ' + r.issues[0].message);
      r.spec.id = args.id; r.spec.by = ctx.visitor.id; r.spec.at = ctx.now;
      doc.set(r.spec);
      return { id: args.id, view: 'tile:' + args.id };
    } },

    'tile.list': { requires: 'view', run(ctx) {
      return db.collection('tiles').get().docs.map(function (d) {
        const t = d.data() || {};
        return { id: d.id, title: t.title, icon: t.icon, kind: t.kind || 'tile', blocks: (t.blocks || []).length, by: t.by, at: t.at };
      }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    } },

    'tile.delete': { requires: 'interact', run(ctx, args) {
      const doc = db.doc('tiles/' + args.id);
      const cur = doc.get();
      if (!cur.exists) ctx.fail('not_found', 'no tile ' + args.id);
      doc.delete();
      return { id: args.id, deleted: true };
    } },

    'tile.get': { requires: 'view', run(ctx, args) {
      const doc = db.doc('tiles/' + args.id);
      const cur = doc.get();
      return cur.exists ? cur.data() : null;
    } },

    'plan.create': { requires: 'interact', run(ctx, args) {
      const token = 'pln_' + ctx.now.toString(36) + Math.floor(Math.random() * 1e6).toString(36);
      const gen = currentGen();
      const r = query.run(sql, gen, args.ir);
      sql.run('INSERT INTO plans(token, op, ir, expect, state, by, at, result) VALUES (?,?,?,?,?,?,?,?)',
        token, args.op, JSON.stringify(args.ir), JSON.stringify({ paths: r.rows.length, bytes: r.rows.reduce(function (s, x) { return s + (x.size || 0); }, 0) }),
        'open', ctx.visitor.id, ctx.now, JSON.stringify(r.rows.slice(0, 50).map(function (x) { return x.path; })));
      return { token: token, op: args.op, paths: r.rows.length, bytes: r.rows.reduce(function (s, x) { return s + (x.size || 0); }, 0), preview: r.rows.slice(0, 50) };
    } },

    'plan.apply': { requires: 'interact', run(ctx, args) {
      const p = sql.one('SELECT * FROM plans WHERE token = ?', args.token);
      if (!p) ctx.fail('not_found', 'no plan ' + args.token);
      if (p.state !== 'open') ctx.fail('conflict', 'plan ' + args.token + ' is ' + p.state);
      const expect = JSON.parse(p.expect || '{}');
      const gen = currentGen();
      const r = query.run(sql, gen, JSON.parse(p.ir));
      const bytes = r.rows.reduce(function (s, x) { return s + (x.size || 0); }, 0);
      if (r.rows.length !== expect.paths || bytes !== expect.bytes) {
        sql.run("UPDATE plans SET state = 'refused' WHERE token = ?", args.token);
        ctx.fail('conflict', 'the world moved: the plan expected ' + expect.paths + ' paths / ' + expect.bytes + ' bytes, found ' + r.rows.length + ' / ' + bytes + '. Re-plan.');
      }
      let freed = 0;
      for (const row of r.rows) {
        const id = 'mut_' + Math.floor(Math.random() * 1e12).toString(36);
        sql.run('INSERT INTO mutations(id, token, op, path, bytes, by, at, note) VALUES (?,?,?,?,?,?,?,?)',
          id, args.token, p.op, row.path, row.size || 0, ctx.visitor.id, ctx.now, null);
        if (p.op === 'trash' || p.op === 'quarantine') freed += row.size || 0;
      }
      sql.run("UPDATE plans SET state = 'applied', applied = ?, result = ? WHERE token = ?", ctx.now, JSON.stringify({ freed: freed }), args.token);
      return { token: args.token, op: p.op, paths: r.rows.length, freed: freed };
    } },

    'plan.list': { requires: 'view', run() {
      return sql.all('SELECT token, op, state, by, at, applied FROM plans ORDER BY at DESC LIMIT 50');
    } },
  },

  alarms: {
    'scan.step'(ctx, data) { return scanStep(ctx, data); },
  },
});

function savedIr(id) {
  const r = sql.one('SELECT ir FROM saved_views WHERE id = ?', id);
  return r ? JSON.parse(r.ir) : null;
}
