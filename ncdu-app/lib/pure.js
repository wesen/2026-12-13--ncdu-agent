// pure.js — determinism helpers. The fixture is a pure function of its spec, so every
// random number in this project comes from here, never Math.random().
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).pure = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // mulberry32: 32-bit, 6 lines, identical in goja, node and the browser.
  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // standard normal, Box-Muller, one cached spare
  function normal(r) {
    var spare = null;
    return function () {
      if (spare != null) { var v = spare; spare = null; return v; }
      var u = 0, v = 0;
      while (u === 0) u = r();
      while (v === 0) v = r();
      var mag = Math.sqrt(-2 * Math.log(u));
      spare = mag * Math.sin(2 * Math.PI * v);
      return mag * Math.cos(2 * Math.PI * v);
    };
  }

  function pick(r, arr) { return arr[Math.floor(r() * arr.length) % arr.length]; }
  function int(r, lo, hi) { return lo + Math.floor(r() * (hi - lo + 1)); }
  function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }

  // compact, order-sensitive hash for cache keys (FNV-1a 64 as hex). Not a security hash.
  function hash(str) {
    var h1 = 0x811c9dc5, h2 = 0xc2b2ae35;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 ^= c; h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= c; h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return ('00000000' + h1.toString(16)).slice(-8) + ('00000000' + h2.toString(16)).slice(-8);
  }

  // stable JSON: sorted keys, no whitespace, functions as {fn: src}
  function canonical(v) {
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'function') return JSON.stringify({ fn: String(v) });
      return JSON.stringify(v === undefined ? null : v);
    }
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    var keys = Object.keys(v).sort();
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (v[k] === undefined) continue;
      out.push(JSON.stringify(k) + ':' + canonical(v[k]));
    }
    return '{' + out.join(',') + '}';
  }

  return { rng: rng, normal: normal, pick: pick, int: int, pad: pad, hash: hash, canonical: canonical };
});
