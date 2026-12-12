// index.js — filesystem entries in, an ncdu-shaped index out.
//
// The rules here are the product (guide 01 §3.3), so they are tested one by one:
//   * hardlinks are counted once, keyed dev:ino, the lexicographically first path owns them;
//   * `alloc` (st_blocks*512) is kept beside `size` (st_size), so sparse files are visible;
//   * an unreadable directory is a row with err set and scanned=2, never "0 bytes";
//   * symlinks are never followed here (that is the provider's job, with a cycle guard).
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).index = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function parentOf(p) {
    var i = p.lastIndexOf('/');
    return i <= 0 ? '/' : p.slice(0, i);
  }
  function depthOf(p) {
    if (p === '/') return 0;
    var n = 0;
    for (var i = 0; i < p.length; i++) if (p[i] === '/') n++;
    return n;
  }

  function buildIndex(generated) {
    var base = generated.base;
    var entries = generated.entries.map(function (e) {
      var c = {};
      for (var k in e) c[k] = e[k];
      c.dup = false;
      return c;
    });

    // ---- hardlink ownership: the first path in sort order owns the bytes
    var groups = {};
    entries.forEach(function (e) {
      if (!e.linkKey) return;
      (groups[e.linkKey] = groups[e.linkKey] || []).push(e);
    });
    Object.keys(groups).forEach(function (k) {
      var g = groups[k].sort(function (a, b) { return a.path < b.path ? -1 : 1; });
      for (var i = 1; i < g.length; i++) g[i].dup = true;
    });

    // ---- every directory that must exist: base, ancestors, declared dirs, unreadable dirs
    var rows = {};
    function ensureDir(p, err) {
      if (!p || rows[p]) {
        if (p && err && !rows[p].err) { rows[p].err = err; rows[p].scanned = 2; }
        return;
      }
      rows[p] = { path: p, name: p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1), parent: p === base ? null : parentOf(p), depth: depthOf(p), bytes: 0, alloc: 0,
        nfiles: 0, ndirs: 0, dupBytes: 0, scanned: err ? 2 : 1, err: err || null };
      if (p !== base && p.indexOf(base) === 0) ensureDir(parentOf(p));
    }
    ensureDir(base);
    (generated.dirs || []).forEach(function (d) { ensureDir(d); });
    entries.forEach(function (e) {
      if (e.isDir) { ensureDir(e.path, e.err); return; }
      ensureDir(e.parent);
    });

    // ---- leaves into their directory
    entries.forEach(function (e) {
      if (e.isDir) return;
      var d = rows[e.parent];
      if (!d) return;
      d.nfiles++;
      if (!e.dup) { d.bytes += e.size || 0; d.alloc += e.alloc || 0; }
      else d.dupBytes += e.alloc || 0;
      if (e.err) d.scanned = 2;
    });

    // ---- roll up, deepest first
    var all = Object.keys(rows).map(function (k) { return rows[k]; });
    all.sort(function (a, b) { return b.depth - a.depth || (a.path < b.path ? -1 : 1); });
    all.forEach(function (d) {
      if (d.parent == null) return;
      var p = rows[d.parent];
      if (!p) return;
      p.bytes += d.bytes;
      p.alloc += d.alloc;
      p.dupBytes += d.dupBytes;
      p.nfiles += d.nfiles;
      p.ndirs += 1;
    });
    // a partial subtree makes its ancestors partial
    all.sort(function (a, b) { return a.depth - b.depth || (a.path < b.path ? -1 : 1); });
    all.forEach(function (d) {
      if (d.scanned === 2 && d.parent && rows[d.parent] && rows[d.parent].scanned !== 2) rows[d.parent].scanned = 2;
    });

    var root = rows[base];
    var errors = entries.filter(function (e) { return e.err; }).map(function (e) { return { path: e.path, err: e.err }; });
    var stats = {
      base: base,
      bytes: root ? root.bytes : 0,
      alloc: root ? root.alloc : 0,
      dupBytes: root ? root.dupBytes : 0,
      nfiles: root ? root.nfiles : 0,
      ndirs: root ? root.ndirs : 0,
      errors: errors.length,
      scanned: root ? root.scanned : 0,
      entries: entries.length,
    };

    return { base: base, entries: entries, dirs: all.sort(function (a, b) { return a.path < b.path ? -1 : 1; }), dirsByPath: rows, stats: stats, errors: errors, anomalies: generated.anomalies || [] };
  }

  return { buildIndex: buildIndex, parentOf: parentOf, depthOf: depthOf };
});
