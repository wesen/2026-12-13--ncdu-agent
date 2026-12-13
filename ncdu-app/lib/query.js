// query.js — IR → SQL (where possible) → rows, plus an honest explain().
//
// Two boundaries shape this file:
//   * the server is where the index lives, so anything expressible in SQL runs there;
//   * a `pure()` predicate is JavaScript, so it runs in the actor's JS engine over rows
//     streamed from the nearest SQL ancestor, with a row budget. explain() says so.
// Never both silently: plan() splits the pipeline at the first JS op, and explain()
// reports `filteredInJs` plus the row count that JS will see.
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).query = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ENTRY_COLS = 'path,name,parent,ext,kind,size,alloc,mtime,nlink';
  var DIR_COLS = 'path,name,parent,depth,bytes,bytes AS size,alloc,nfiles,ndirs,dup_bytes AS dupBytes,scanned,err';

  var CMP = { eq: '=', ne: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' };

  // group keys that SQL can compute
  var GROUP_EXPR = {
    ext: "coalesce(nullif(ext,''),'(none)')",
    kind: "coalesce(nullif(kind,''),'(unknown)')",
    parent: 'parent',
    depth: 'cast(depth as integer)',
    scanned: 'cast(scanned as integer)',
  };

  var ORDER_COLS = { path: 1, name: 1, parent: 1, ext: 1, kind: 1, size: 1, alloc: 1, mtime: 1, nlink: 1,
    depth: 1, nfiles: 1, ndirs: 1, dupBytes: 1, scanned: 1, bytes: 1, key: 1, files: 1 };

  // BINARY order puts the literal subtree prefix p + '/' immediately
  // before p + '0'. Use that half-open interval with the (gen,path) index.
  function srcSql(n, gen, unordered) {
    var order = unordered ? '' : ' ORDER BY size DESC';
    if (n.op === 'files') return { sql: 'SELECT ' + ENTRY_COLS + " FROM fs_entries WHERE gen = ? AND kind <> 'dir'" + order, params: [gen] };
    if (n.op === 'tree') return { sql: 'SELECT ' + ENTRY_COLS + " FROM fs_entries WHERE gen = ? AND kind <> 'dir' AND (path = ? OR (path >= ? AND path < ?))" + order, params: [gen, n.path, n.path + '/', n.path + '0'] };
    if (n.op === 'dirs') return { sql: 'SELECT ' + DIR_COLS + ' FROM fs_dirs WHERE gen = ? AND (path = ? OR (path >= ? AND path < ?))' + (unordered ? '' : ' ORDER BY bytes DESC'), params: [gen, n.path, n.path + '/', n.path + '0'] };
    return null;
  }

  // plan(n) → { sql: {sql, params} | null, ops: [ ... ] }  (ops apply innermost first)
  function plan(n, gen, unordered) {
    if (!n || typeof n !== 'object') throw new Error('not a component');
    var base = srcSql(n, gen, unordered);
    if (base) return { sql: base, ops: [] };
    var inner = plan(n.of, gen, (unordered || n.op === 'groupBy') && n.op !== 'limit');
    switch (n.op) {
      case 'where': {
        if (inner.sql) {
          var cmp = CMP[n.cmp];
          if (cmp) {
            return { sql: { sql: 'SELECT * FROM (' + inner.sql.sql + ') WHERE ' + n.field + ' ' + cmp + ' ?', params: inner.sql.params.concat([n.value]) }, ops: inner.ops };
          }
          if (n.cmp === 'in') {
            return { sql: { sql: 'SELECT * FROM (' + inner.sql.sql + ') WHERE ' + n.field + ' IN (' + n.value.map(function () { return '?'; }).join(',') + ')', params: inner.sql.params.concat(n.value) }, ops: inner.ops };
          }
          if (n.cmp === 'like') {
            return { sql: { sql: 'SELECT * FROM (' + inner.sql.sql + ') WHERE ' + n.field + ' LIKE ?', params: inner.sql.params.concat([n.value]) }, ops: inner.ops };
          }
          if (n.cmp === 'under') {
            return { sql: { sql: 'SELECT * FROM (' + inner.sql.sql + ') WHERE (path = ? OR (path >= ? AND path < ?))', params: inner.sql.params.concat([n.value, n.value + '/', n.value + '0']) }, ops: inner.ops };
          }
        }
        return { sql: inner.sql, ops: inner.ops.concat([{ type: 'where', field: n.field, cmp: n.cmp, value: n.value }]) };
      }
      case 'whereJs':
        return { sql: inner.sql, ops: inner.ops.concat([{ type: 'whereJs', src: n.src, cfg: n.cfg || {} }]) };
      case 'groupBy': {
        var key = n.key;
        var expr = typeof key === 'string' && (sourceKind(n.of) === 'entries' || key === 'parent') ? GROUP_EXPR[key] : null;
        if (inner.sql && expr && !inner.ops.length) {
          return { sql: { sql: 'SELECT ' + expr + ' AS key, sum(size) AS bytes, sum(alloc) AS alloc, count(*) AS files FROM (' + inner.sql.sql + ') GROUP BY 1 ORDER BY bytes DESC', params: inner.sql.params }, ops: [] };
        }
        return { sql: inner.sql, ops: inner.ops.concat([{ type: 'group', key: key }]) };
      }
      case 'orderBy': {
        if (unordered) return inner;
        var col = ORDER_COLS[n.field] ? n.field : null;
        if (inner.sql && col && !inner.ops.length) {
          return { sql: { sql: 'SELECT * FROM (' + inner.sql.sql + ') ORDER BY ' + col + ' ' + (n.dir === 'asc' ? 'ASC' : 'DESC'), params: inner.sql.params }, ops: [] };
        }
        return { sql: inner.sql, ops: inner.ops.concat([{ type: 'order', field: n.field, dir: n.dir }]) };
      }
      case 'limit': {
        if (inner.sql && !inner.ops.length) {
          return { sql: { sql: 'SELECT * FROM (' + inner.sql.sql + ') LIMIT ?', params: inner.sql.params.concat([n.n]) }, ops: [] };
        }
        return { sql: inner.sql, ops: inner.ops.concat([{ type: 'limit', n: n.n }]) };
      }
      default:
        throw new Error('unknown op "' + n.op + '"');
    }
  }

  function cmpOk(v, cmp, w) {
    switch (cmp) {
      case 'eq': return v === w;
      case 'ne': return v !== w;
      case 'gt': return v > w;
      case 'gte': return v >= w;
      case 'lt': return v < w;
      case 'lte': return v <= w;
      case 'in': return Array.isArray(w) && w.indexOf(v) >= 0;
      case 'like': return new RegExp('^' + String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$').test(String(v));
      case 'under': return String(v) === w || String(v).indexOf(String(w) + '/') === 0;
      default: return false;
    }
  }

  function applyOps(rows, ops, o) {
    var log = [];
    var budget = (o && o.budget) || 250000;
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.type === 'where') {
        rows = rows.filter(function (r) { return cmpOk(r[op.field], op.cmp, op.value); });
      } else if (op.type === 'whereJs') {
        var fn = toFn(op.src);
        var n = 0;
        var cfg = op.cfg || {};
        rows = rows.filter(function (r) { if (n++ > budget) throw new Error('whereJs scanned more than ' + budget + ' rows; narrow the SQL part first (bigger, ext, under)'); return !!fn(r, cfg); });
        log.push('whereJs: JS predicate over ' + rows.length + ' rows');
      } else if (op.type === 'group') {
        var keyFn = typeof op.key === 'string' ? null : toFn(op.key.src || op.key);
        var keyCfg = (op.key && op.key.cfg) || {};
        var m = new Map();
        rows.forEach(function (r) {
          var k = keyFn ? keyFn(r, keyCfg) : r[op.key];
          if (k == null || k === '') k = '(none)';
          var g = m.get(k);
          if (!g) { g = { key: k, bytes: 0, alloc: 0, files: 0 }; m.set(k, g); }
          g.bytes += r.size || 0; g.alloc += r.alloc || 0; g.files += 1;
        });
        rows = Array.from(m.values()).sort(function (a, b) { return b.bytes - a.bytes; });
      } else if (op.type === 'order') {
        var f = op.field, asc = op.dir === 'asc';
        rows = rows.slice().sort(function (a, b) { return (a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : 0) * (asc ? 1 : -1); });
      } else if (op.type === 'limit') {
        rows = rows.slice(0, op.n);
      }
    }
    return { rows: rows, log: log };
  }

  // server-side: only used in the actor (goja), never in the page
  function toFn(src) {
    /* eslint-disable no-new-func */
    return new Function('return (' + src + ')')();
  }

  function describe(n) {
    switch (n.op) {
      case 'files': return 'files: every file in the index';
      case 'tree': return 'tree: files under ' + n.path;
      case 'dirs': return 'dirs: directories under ' + n.path;
      case 'where': return 'where ' + n.field + ' ' + n.cmp + ' ' + JSON.stringify(n.value) + (CMP[n.cmp] ? ' (SQL)' : ' (SQL)');
      case 'whereJs': return 'whereJs: a JS predicate, over rows from the index';
      case 'groupBy': return 'group by ' + (typeof n.key === 'string' ? n.key : 'a JS key function');
      case 'orderBy': return 'order by ' + n.field + ' ' + n.dir;
      case 'limit': return 'limit ' + n.n;
      default: return n.op;
    }
  }

  function walk(n, fn) { if (!n) return; fn(n); walk(n.of, fn); }

  // which row shape does this pipeline start from?
  function sourceKind(n) {
    while (n && n.op !== 'files' && n.op !== 'tree' && n.op !== 'dirs') n = n.of;
    return !n ? null : n.op === 'dirs' ? 'dirs' : 'entries';
  }

  // explain(db, gen, ir) → the numbers a person needs before saying yes.
  //   scanned: rows the source produces (what the database reads)
  //   matched: rows after filters and folds, before a root limit
  //   rows:    rows the call returns
  function explain(db, gen, n, sourceCount) {
    function countRows(planSql) {
      if (!planSql) return 0;
      try { return db.one.apply(db, ['SELECT count(*) AS n FROM (' + planSql.sql + ')'].concat(planSql.params)).n; }
      catch (e) { return -1; }
    }
    var src = null;
    walk(n, function (x) { if (!src && (x.op === 'files' || x.op === 'tree' || x.op === 'dirs')) src = x; });
    // The completed disk rollup counts names, including hard links.
    var scanned = sourceCount != null ? sourceCount : countRows(srcSql(src, gen, true));
    var noLimit = n.op === 'limit' ? n.of : n;
    // Sorting cannot change cardinality above the last limit.
    while (noLimit.op === 'orderBy') noLimit = noLimit.of;
    var matched = noLimit === src ? scanned : countRows(plan(noLimit, gen, true).sql);
    if (matched < 0) matched = scanned;
    var p = plan(n, gen);
    var exact = p.ops.length === 0;
    var rows = exact ? (n.op === 'limit' ? Math.min(matched, n.n) : matched) : null;
    if (exact && rows < 0) rows = matched;
    var limitAtRoot = n.op === 'limit' ? n.n : null;
    var ops = [];
    walk(n, function (x) { ops.unshift(describe(x)); });
    return {
      rows: rows,
      rowsUpper: exact ? rows : (limitAtRoot != null ? Math.min(limitAtRoot, matched) : matched),
      exact: exact,
      matched: matched, scanned: scanned, bytes: 0,
      filteredInJs: p.ops.some(function (o) { return o.type === 'whereJs'; }),
      jsOps: p.ops.length,
      plan: ops,
      sql: p.sql ? p.sql.sql : null,
    };
  }

  function run(db, gen, n, o) {
    var p = plan(n, gen);
    var rows = p.sql ? db.all.apply(db, [p.sql.sql].concat(p.sql.params)) : [];
    var after = applyOps(rows, p.ops, o);
    return { rows: after.rows, scanned: rows.length, jsOps: p.ops.length, log: after.log };
  }

  return { plan: plan, run: run, explain: explain, applyOps: applyOps, describe: describe, GROUP_EXPR: GROUP_EXPR, ORDER_COLS: ORDER_COLS, CMP: CMP };
});
