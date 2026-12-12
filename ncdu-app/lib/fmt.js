// fmt.js — one formatter, shared by the UI, the agent's YAML output and the actor.
// UMD: `module.exports` in slop's actor / node tests, `NCDU.fmt` in the browser.
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).fmt = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

  function bytes(n, opt) {
    if (n == null || !isFinite(n)) return '—';
    var neg = n < 0; n = Math.abs(n);
    var i = 0;
    while (n >= 1024 && i < UNITS.length - 1) { n /= 1024; i++; }
    var digits = opt && opt.digits != null ? opt.digits : (i === 0 ? 0 : n < 10 ? 2 : n < 100 ? 1 : 0);
    return (neg ? '-' : '') + n.toFixed(digits) + ' ' + UNITS[i];
  }

  function count(n) {
    if (n == null || !isFinite(n)) return '—';
    return Math.round(n).toLocaleString('en-US');
  }

  function pct(n, digits) {
    if (n == null || !isFinite(n)) return '—';
    return (n * 100).toFixed(digits == null ? 1 : digits) + '%';
  }

  function ms(n) {
    if (n == null || !isFinite(n)) return '—';
    if (n < 1000) return Math.round(n) + ' ms';
    if (n < 60000) return (n / 1000).toFixed(n < 10000 ? 1 : 0) + ' s';
    return Math.floor(n / 60000) + 'm' + Math.round((n % 60000) / 1000) + 's';
  }

  function duration(sec) {
    if (sec == null || !isFinite(sec)) return '—';
    sec = Math.abs(Math.round(sec));
    var d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (d) return d + 'd ' + h + 'h';
    if (h) return h + 'h ' + m + 'm';
    if (m) return m + 'm';
    return s + 's';
  }

  // unix seconds
  function date(t) {
    if (t == null || !isFinite(t)) return '—';
    var d = new Date(t * 1000);
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }

  function ago(t, now) {
    if (t == null || !isFinite(t)) return '—';
    var s = (now == null ? Math.floor(Date.now() / 1000) : now) - t;
    if (s < 60) return 'just now';
    return duration(s) + ' ago';
  }

  function ratio(n) {
    if (n == null || !isFinite(n)) return '—';
    return n.toFixed(n < 10 ? 2 : 1) + '×';
  }

  var FORMATS = { bytes: bytes, count: count, pct: pct, ms: ms, duration: duration, date: date, ago: ago, ratio: ratio, raw: function (v) { return v == null ? '—' : String(v); } };

  function fmt(value, format, opt) {
    if (format === 'auto' || format == null) {
      if (typeof value === 'number') return Math.abs(value) >= 1024 ? count(value) : String(+value.toFixed(4));
      return value == null ? '—' : String(value);
    }
    var f = FORMATS[format];
    if (!f) return value == null ? '—' : String(value);
    return f(value, opt);
  }

  return { bytes: bytes, count: count, pct: pct, ms: ms, duration: duration, date: date, ago: ago, ratio: ratio, fmt: fmt, FORMATS: FORMATS };
});
