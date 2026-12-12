// eval-worker.js — where the agent's code runs: a worker with no DOM, no storage, no
// claude, and only the API. Data comes back through a small RPC to the page, so the
// sandbox can do exactly what the API allows and nothing else.
self.NCDU = {};
importScripts('../lib/pure.js', '../lib/fmt.js', '../lib/ir.js', '../lib/guard.js', '../lib/docs.js', '../lib/components.js', '../lib/spec.js');

var seq = 0, pending = {};
function rpc(action, args) {
  return new Promise(function (res, rej) {
    var id = ++seq;
    pending[id] = { res: res, rej: rej };
    self.postMessage({ type: 'call', id: id, action: action, args: args });
  });
}

var runtime = self.NCDU.components.makeRuntime({
  now: function () { return Math.floor(Date.now() / 1000); },
  gen: function () { return 1; },
  exec: function (ir) { return rpc('q.run', { ir: ir }); },
  explain: function (ir) { return rpc('q.explain', { ir: ir }); },
  plan: function (op, ir, opts) { return rpc('plan.create', { op: op, ir: ir, expect: opts && opts.expect }); },
});

var VARS = {};   // JSON values the agent chose to keep, by name

function yaml(v, ind, depth) {
  ind = ind || ''; depth = depth || 0;
  if (v === undefined) return 'undefined';
  if (v === null || typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return isFinite(v) ? String(+v.toFixed(5)) : String(v);
  if (typeof v === 'string') return v.length < 160 && !/\n/.test(v) ? v : JSON.stringify(v.length > 160 ? v.slice(0, 160) + '…' : v);
  if (typeof v === 'function') return '[function ' + (v.name || '') + ']';
  if (typeof v !== 'object') return String(v);
  if (depth > 4) return Array.isArray(v) ? '[array ' + v.length + ']' : '{…}';
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (v.every(function (x) { return typeof x === 'number'; })) return '[' + v.slice(0, 32).map(String).join(', ') + (v.length > 32 ? ', …' : '') + ']';
    return '\n' + v.slice(0, 40).map(function (x) { return ind + '- ' + yaml(x, ind + '  ', depth + 1).replace(/^\s+/, ''); }).join('\n') + (v.length > 40 ? '\n' + ind + '# … ' + (v.length - 40) + ' more' : '');
  }
  var keys = Object.keys(v);
  if (!keys.length) return '{}';
  return '\n' + keys.slice(0, 40).map(function (k) { return ind + k + ': ' + yaml(v[k], ind + '  ', depth + 1); }).join('\n');
}

// ui: the agent's only way to make views. It never touches layout; the page decides where
// a view goes when it receives the 'open' message below.
function compileReport(r) {
  var blocks = [];
  (r.sections || []).forEach(function (sec) {
    if (sec.heading) blocks.push({ kind: 'markdown', span: 12, text: '### ' + sec.heading });
    if (sec.text) blocks.push({ kind: 'markdown', span: 12, text: sec.text });
    if (sec.stats) blocks.push({ kind: 'stats', span: 12, items: sec.stats });
    if (sec.table) blocks.push(Object.assign({ kind: 'table', span: 12, columns: ['path', 'size', 'verdict'] }, sec.table));
    if (sec.blocks) blocks = blocks.concat(sec.blocks);
  });
  if (r.actions) blocks.push({ kind: 'actions', span: 12, buttons: r.actions });
  return { v: 1, kind: 'report', title: r.title, subtitle: r.subtitle || '', icon: r.icon || 'chart', blocks: blocks.slice(0, 8) };
}

var ui = {
  tile: function (spec) {
    return rpc('tile.create', { spec: spec }).then(function (r) {
      self.postMessage({ type: 'open', view: r.view, id: r.id });
      return r;
    });
  },
  report: function (r) { return ui.tile(compileReport(r)); },
  update: function (id, patch) { return rpc('tile.update', { id: id, patch: patch }); },
  list: function () { return rpc('tile.list', {}); },
  remove: function (id) { return rpc('tile.delete', { id: id }); },
  specDoc: function () { return self.NCDU.spec.doc(); },
  blockKinds: function () { return Object.keys(self.NCDU.spec.BLOCKS); },
};

function scopeApi() {
  var api = Object.assign({}, runtime, {
    ui: ui,
    vars: function (k, v) {
      if (arguments.length === 0) return VARS;
      if (arguments.length === 1) return VARS[k];
      VARS[k] = v; return v;
    },
    forget: function (k) { if (k == null) VARS = {}; else delete VARS[k]; return true; },
    console: null,
  });
  return api;
}

self.onmessage = function (e) {
  var m = e.data || {};
  if (m.type === 'reply') {
    var p = pending[m.id];
    if (!p) return;
    delete pending[m.id];
    if (m.ok) p.res(m.value);
    else { var err = new Error(m.message || 'host error'); err.code = m.code || 'host'; p.rej(err); }
    return;
  }
  if (m.type !== 'eval') return;

  var logs = [];
  var consoleShim = {
    log: function () { logs.push(Array.prototype.map.call(arguments, function (a) { return typeof a === 'string' ? a : yaml(a).trim(); }).join(' ')); },
    warn: function () { logs.push('warn: ' + Array.prototype.join.call(arguments, ' ')); },
    error: function () { logs.push('error: ' + Array.prototype.join.call(arguments, ' ')); },
  };
  var api = scopeApi();
  api.console = consoleShim;
  api.log = function () { consoleShim.log.apply(null, arguments); };

  var names = Object.keys(api).filter(function (k) { return /^[A-Za-z_$][\w$]*$/.test(k); });
  var t0 = Date.now(), out, error = null;
  try {
    /* eslint-disable no-new-func */
    var fn = new Function(names.join(','), '"use strict";return (async () => {\n' + m.code + '\n})();\n//# sourceURL=agent-eval.js');
    out = fn.apply(null, names.map(function (k) { return api[k]; }));
  } catch (e) { error = e; }

  Promise.resolve(out).then(function (value) {
    var text = error ? 'Error: ' + (error.message || String(error)) : yaml(value).replace(/^\n/, '');
    if (logs.length) text = 'logs:\n' + logs.join('\n') + '\n---\n' + text;
    if (text.length > 9000) text = text.slice(0, 9000) + '\n… cut (' + text.length + ' chars). Return less: pick fields, slice arrays, aggregate first.';
    self.postMessage({ type: 'result', id: m.id, ok: !error, text: text, ms: Date.now() - t0 });
  }).catch(function (e) {
    self.postMessage({ type: 'result', id: m.id, ok: false, text: 'Error: ' + (e && e.message ? e.message : String(e)), ms: Date.now() - t0 });
  });
};
