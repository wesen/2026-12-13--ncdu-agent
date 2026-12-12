// guard.js — proxies that turn a misuse into a sentence, not a TypeError.
// Every public object (component, api namespace, DocNode) is wrapped: unknown members
// suggest, wrong arity names the usage, assignment explains immutability, awaiting a
// component explains run().
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).guard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function editDistance(a, b) {
    a = String(a); b = String(b);
    var m = a.length, n = b.length, prev = [], cur = [], i, j;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur = [i];
      for (j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }

  // the closest legal name, by edit distance, or null
  function nearest(word, names) {
    var best = null, bestD = 3;
    word = String(word);
    (names || []).forEach(function (n) {
      var d = editDistance(word, n);
      if (d < bestD) { bestD = d; best = n; }
    });
    if (best) return best;
    // 'barchart' is not within 3 edits of 'bar', but one contains the other
    var pref = null;
    (names || []).forEach(function (n) {
      var lname = String(n).toLowerCase(), lw = word.toLowerCase();
      if (lw.indexOf(lname) === 0 || lname.indexOf(lw) === 0) {
        if (!pref || lname.length > pref.length) pref = String(n);
      }
    });
    return pref;
  }

  function usageError(kind, message, extra) {
    var e = new Error(message);
    e.kind = kind;
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    return e;
  }

  // guard(target, meta) — meta: {name, doc?, methods?: [...], usage?: {name: 'where(pred)'}}
  function shortName(n) {
    n = String(n || 'this component');
    return n.length > 60 ? n.slice(0, 57) + '…' : n;
  }

  function guard(target, meta) {
    var names = meta.methods || Object.keys(target);
    meta = Object.assign({}, meta, { name: shortName(meta.name) });
    return new Proxy(target, {
      get: function (t, k, r) {
        if (k === 'then') return undefined;               // never accidentally thenable
        if (typeof k === 'symbol') return Reflect.get(t, k, r);
        if (k in t) {
          var v = Reflect.get(t, k, r);
          if (typeof v === 'function' && !v.__guarded) {
            var g = function () { return v.apply(r, arguments); };
            g.__guarded = true;
            g.__name = k;
            return g;
          }
          return v;
        }
        var near = nearest(k, names);
        throw usageError('UnknownMember',
          (meta.name || 'this') + ' has no `' + k + '`' + (near ? '. Did you mean `' + near + '`?' : '?') +
          ' known: ' + names.slice(0, 14).join(', '),
          { member: k, suggestion: near, known: names.slice() });
      },
      set: function (t, k) {
        throw usageError('Immutable',
          (meta.name || 'a component') + ' is immutable: `' + String(k) + '` cannot be set. Methods return a new one' +
          (meta.example ? ' — e.g. ' + meta.example : '') + '.',
          { member: String(k) });
      },
      deleteProperty: function (t, k) {
        throw usageError('Immutable', 'cannot delete `' + String(k) + '` from ' + (meta.name || 'a component'), { member: String(k) });
      },
    });
  }

  // a typed argument check with a usage line, used by components for numbers/fields
  function want(kind, value, argName, usage, ok) {
    if (ok(value)) return value;
    var got = value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value;
    throw usageError('TypeError', argName + ' wants ' + kind + '; got ' + got + (usage ? ' — usage: ' + usage : ''), { arg: argName });
  }

  var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
  var isStr = function (v) { return typeof v === 'string' && v.length > 0; };

  return { guard: guard, nearest: nearest, usageError: usageError, want: want, isNum: isNum, isStr: isStr, editDistance: editDistance };
});
