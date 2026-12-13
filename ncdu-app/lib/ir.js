// ir.js — the IR: constructors, structural ids, and validation.
// An IR is plain JSON. Lambdas appear only as source strings ({fn: "f => ..."}), so an
// IR can be cached, hashed, stored in a tile spec and replayed.
(function (root, factory) {
  var pure = typeof module !== 'undefined' && module.exports ? require('./pure.js') : (root.NCDU || {}).pure;
  var api = factory(pure);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).ir = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (pure) {
  'use strict';

  // ---- lambdas are values with a brand, not bare functions
  function pureFn(fn) {
    if (typeof fn !== 'function') throw new TypeError('pure() wants a function');
    var src = String(fn);
    if (/=>|function/.test(src) === false) throw new TypeError('pure(): cannot read the source of that function');
    return { __pure: true, src: src, hash: pure.hash(src) };
  }

  function isPure(v) { return !!(v && v.__pure); }

  // ---- node constructors (all immutable plain objects)
  function node(op, fields) {
    var n = { op: op };
    if (fields) Object.keys(fields).forEach(function (k) { if (fields[k] !== undefined) n[k] = fields[k]; });
    return n;
  }

  var ir = {
    files: function () { return node('files'); },
    dirs: function (path) { return node('dirs', { path: path || '/' }); },
    tree: function (path) { return node('tree', { path: path || '/' }); },
    where: function (of, field, cmp, value) { return node('where', { of: of, field: field, cmp: cmp, value: value }); },
    whereJs: function (of, fn) { return node('whereJs', { of: of, src: isPure(fn) ? fn.src : String(fn) }); },
    groupBy: function (of, key) { return node('groupBy', { of: of, key: key }); },
    orderBy: function (of, field, dir) { return node('orderBy', { of: of, field: field, dir: dir === 'asc' ? 'asc' : 'desc' }); },
    limit: function (of, n) { return node('limit', { of: of, n: n }); },
  };

  var STRUCTURED_FIELDS = {
    entries: ['path', 'name', 'parent', 'ext', 'kind', 'size', 'alloc', 'mtime', 'nlink'],
    dirs: ['path', 'name', 'parent', 'depth', 'size', 'bytes', 'alloc', 'nfiles', 'ndirs', 'dupBytes', 'scanned'],
    grouped: ['key', 'bytes', 'alloc', 'files'],
  };
  var ACTIVITY_FIELDS = ['oldestFileMtime', 'newestFileMtime', 'newestFilePath'];
  function fields(n) {
    var cols = STRUCTURED_FIELDS[kindOfSource(n)] || [];
    return n.activity ? cols.concat(ACTIVITY_FIELDS) : cols.slice();
  }
  var CMPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'like', 'under'];
  var PARAMS = { $self: 1 };

  function kindOfSource(n) {
    if (!n) return null;
    if (n.op === 'files' || n.op === 'tree') return 'entries';
    if (n.op === 'dirs') return 'dirs';
    if (n.op === 'groupBy') return 'grouped';
    return kindOfSource(n.of);
  }

  function validate(n, depth) {
    depth = depth || 0;
    var errs = [];
    if (!n || typeof n !== 'object') return ['not a component: ' + String(n)];
    if (depth > 24) return ['too deep (max 24 nested components)'];
    if (n.activity && (depth || n.op !== 'limit' || kindOfSource(n) !== 'dirs'))
      errs.push('withActivity() needs a limited directory query, e.g. dirs("/demo").limit(10).withActivity()');
    switch (n.op) {
      case 'files': case 'tree': case 'dirs': break;
      case 'where': {
        var k = kindOfSource(n.of);
        if (!CMPS.includes(n.cmp)) errs.push('cmp "' + n.cmp + '" (one of ' + CMPS.join(', ') + ')');
        var fields = STRUCTURED_FIELDS[k] || [];
        if (!fields.includes(n.field)) errs.push('field "' + n.field + '" on ' + k + ' (one of ' + fields.join(', ') + ')');
        if (n.cmp === 'under' && n.field !== 'path') errs.push('under requires path');
        if (n.cmp === 'in' && !Array.isArray(n.value)) errs.push('in wants an array');
        break;
      }
      case 'whereJs': if (!n.src) errs.push('whereJs needs a function'); break;
      case 'groupBy': {
        var kk = kindOfSource(n.of);
        if (kk === 'grouped') errs.push('cannot group an already grouped component');
        if (typeof n.key === 'function' || (n.key && n.key.__pure)) errs.push('a group key must be a field name or a pure() function, not a raw function');
        break;
      }
      case 'orderBy': {
        var ko = kindOfSource(n.of);
        var fo = STRUCTURED_FIELDS[ko] || [];
        if (!fo.includes(n.field)) errs.push('orderBy field "' + n.field + '" on ' + ko + ' (one of ' + fo.join(', ') + ')');
        break;
      }
      case 'limit': if (!(n.n > 0 && n.n <= 5000)) errs.push('limit(n) wants 1..5000, got ' + n.n); break;
      default: return ['unknown op "' + n.op + '"'];
    }
    if (n.of) errs = errs.concat(validate(n.of, depth + 1));
    return errs;
  }

  function id(n) { return pure.hash(pure.canonical(n)); }

  return { fields: fields, pure: pureFn, isPure: isPure, ir: ir, validate: validate, id: id, kindOfSource: kindOfSource, STRUCTURED_FIELDS: STRUCTURED_FIELDS, CMPS: CMPS };
});
