// eval-worker.js — where the agent's code runs: a worker with no DOM, no storage, no
// claude, and only the API. Data comes back through a small RPC to the page, so the
// sandbox can do exactly what the API allows and nothing else.
self.NCDU = {};
importScripts('../lib/pure.js', '../lib/fmt.js', '../lib/ir.js', '../lib/guard.js', '../lib/docs.js', '../lib/components.js', '../lib/spec.js');

var disk = false, generation = 1, seq = 0, pending = {};
function rpc(action, args) {
  return new Promise(function (res, rej) {
    var id = ++seq;
    pending[id] = { res: res, rej: rej };
    self.postMessage({ type: 'call', id: id, action: action, args: args });
  });
}

var runtime;
function makeRuntime() {
  return self.NCDU.components.makeRuntime({
    disk: disk,
    now: function () { return Math.floor(Date.now() / 1000); },
    gen: function () { return generation; },
    exec: async function (ir) {
      var start = Date.now();
      var response = await rpc('q.run', { ir: ir });
      if (disk) response.ms = Date.now() - start;
      return response;
    },
    explain: function (ir) { return rpc('q.explain', { ir: ir }); },
    plan: function (op, ir, opts) { return rpc('plan.create', { op: op, ir: ir, expect: opts && opts.expect }); },
  });
}

var VARS = {};   // JSON values the agent chose to keep, by name

function yaml(v, ind, depth) {
  ind = ind || ''; depth = depth || 0;
  if (v === undefined) return 'undefined';
  if (v === null || typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return isFinite(v) ? String(+v.toFixed(5)) : String(v);
  if (typeof v === 'string') {
    var bounded = v.slice(0, self.NCDU.spec.MAX_RESULT);
    return /\n/.test(bounded) ? JSON.stringify(bounded) : bounded;
  }
  if (typeof v === 'function') return '[function ' + (v.name || '') + ']';
  if (typeof v !== 'object') return String(v);
  if (typeof v.then === 'function') return '[Promise — await it]';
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

// A spec says { q: <IR> }, but the natural thing to write is { q: files().bigger(…) }.
// Convert components here, in the sandbox, before anything is serialized or sent.
function irOf(v) {
  if (v && typeof v.toIR === 'function') return v.toIR();
  return v;
}
function normalizeSpec(spec) {
  var out = JSON.parse(JSON.stringify(spec, function (k, v) { return (v && typeof v.toIR === 'function') ? v.toIR() : v; }));
  (out.blocks || []).forEach(function (b) {
    if (b && b.bind && b.bind.q) b.bind.q = irOf(b.bind.q);
    (b && b.items || []).forEach(function (it) { if (it && it.bind && it.bind.q) it.bind.q = irOf(it.bind.q); });
  });
  return out;
}

function previewSpec(spec) {
  return normalizeSpec(Object.assign({v: 1}, spec));
}
var ui = {
  table: function (q, options) {
    var ir = irOf(q);
    if (!ir || !ir.op) throw new Error('ui.table needs the query before .run()');
    var defaults = {
      dirs: ['path','alloc','nfiles'], entries: ['path','alloc','size','mtime'],
      grouped: ['key','alloc','files']
    };
    var columns = defaults[self.NCDU.ir.kindOfSource(ir)];
    if (ir.activity) columns = columns.concat(['newestFileMtime','newestFilePath']);
    return Object.assign({columns: columns}, options,
      {kind: 'table', bind: {q: ir}});
  },
  validate: function (spec) {
    return self.NCDU.spec.validate(previewSpec(spec), {disk:disk});
  },
  tile: function (spec) {
    spec = normalizeSpec(spec);
    return rpc('tile.create', { spec: spec }).then(function (r) {
      self.postMessage({ type: 'open', view: r.view, id: r.id });
      return r;
    });
  },
  report: function (r) { return ui.tile(compileReport(r)); },
  doc: function () { return self.NCDU.spec.doc(disk); },
  help: function () { return self.NCDU.spec.doc(disk).toPrompt(); },
  update: function (id, patch) { return rpc('tile.update', { id: id, patch: patch }); },
  list: function () { return rpc('tile.list', {}); },
  remove: function (id) { return rpc('tile.delete', { id: id }); },
  specDoc: function () { return self.NCDU.spec.doc(disk); },
  blockKinds: function () { return Object.keys(self.NCDU.spec.BLOCKS); },
};

// fx: direct calls for runtime probing (guide 01 §4). Each one is bounded and each one
// reports what it read, so the model can reason about cost.
var fx = {
  overview: async function () {
    const [status, snapshots, errors] = await Promise.all([fx.status(), fx.snapshots(), fx.errors()]);
    return { status, snapshots, errors };
  },
  modified: function (seconds, asOf = Date.now() / 1000) {
    if (seconds === null) return { date: null, daysSinceModification: null };
    if (!Number.isFinite(seconds) || !Number.isFinite(asOf))
      throw Error('fx.modified(mtime, asOf) expects Unix seconds or a null mtime');
    return {
      date: new Date(seconds * 1000).toISOString().slice(0, 10),
      daysSinceModification: Math.floor((asOf - seconds) / 86400),
    };
  },
  snapshots: function () { return rpc('scan.list', {}); },
  status: function () { return rpc('scan.status', {}); },
  errors: function () { return rpc('scan.errors', {}); },
  stat: function (p) {
    if (disk) return rpc('file.stat', { path: p });
    return rpc('file.read', { path: p, range: [0, 0] }).then(function (r) {
      return { path: r.path, size: r.size, readable: r.bytes != null };
    });
  },
  read: function (p, o) { return rpc('file.read', { path: p, range: (o && o.range) || [0, 4096] }); },
  verify: function (paths, checks) {
    var list = Array.isArray(paths) ? paths : [paths];
    if (list.length > 500) return Promise.reject(new Error('verify takes at most 500 paths per call; narrow the query first'));
    return rpc('file.verify', { paths: list, checks: checks || ['magic', 'truncated'] });
  },
  dir: function (p) { return runtime.dirs(p).run().then(function (r) { return r.rows.filter(function (d) { return d.path === p; })[0] || null; }); },
  list: function (p) { return runtime.files().under(p).limit(200).run(); },
  findings: function (p) { return rpc('file.verify', { paths: [p], checks: ['magic', 'truncated', 'empty'] }); },
};

function scopeApi(onPreview) {
  var api = Object.assign({}, runtime, {
    save: function (id, q, title) { return rpc('q.save', {id: id, title: title || id, ir: irOf(q)}); },
    ui: Object.assign({}, ui, {preview: onPreview}),
    fx: fx,
    // shorthand the model reaches for: explain(q) and run(q)
    explain: function (q) { return q.explain(); },
    run: function (q, o) { return q.run(o); },
    verify: fx.verify,
    read: fx.read,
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
    else {
      var message = m.message || 'host error';
      if (disk && /turn took longer|activity exceeded/i.test(message))
        message += '. Narrow files(path) to one subtree. Rank directories without withActivity(), then request activity for one exact path. A smaller limit alone may still scan all descendants.';
      var err = new Error(message);
      err.code = m.code || 'host';
      p.rej(err);
    }
    return;
  }
  if (m.type !== 'eval') return;

  disk = m.disk; generation = m.gen;
  if (!runtime) runtime = makeRuntime();
  var logs = [];
  var consoleShim = {
    log: function () { logs.push(Array.prototype.map.call(arguments, function (a) { return typeof a === 'string' ? a : yaml(a).trim(); }).join(' ')); },
    warn: function () { logs.push('warn: ' + Array.prototype.join.call(arguments, ' ')); },
    error: function () { logs.push('error: ' + Array.prototype.join.call(arguments, ' ')); },
  };
  // A preview belongs to this invocation, independent of the names in its
  // return value. The model sometimes returns {preview: ui.preview(...), status}.
  var proposed;
  var api = scopeApi(function (spec) {
    if (proposed) throw new Error('Use one ui.preview with multiple blocks in this eval');
    proposed = previewSpec(spec);
  });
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
    if (value && Object.hasOwn(value,'toMarkdown') && typeof value.toMarkdown === 'function') value = value.toMarkdown();
    var text = error ? 'Error: ' + (error.message || String(error)) : typeof value === 'string' ? value : yaml(value).replace(/^\n/, '');
    if (logs.length) text = 'logs:\n' + logs.join('\n') + '\n---\n' + text;
    if (text.length > self.NCDU.spec.MAX_RESULT) text = text.slice(0, self.NCDU.spec.MAX_RESULT) + '\n… cut (' + text.length + ' chars). Return less: pick fields, slice arrays, aggregate first.';
    self.postMessage({ type: 'result', id: m.id, ok: !error, text: text, ms: Date.now() - t0,
      preview: !error ? proposed : undefined });
  }).catch(function (e) {
    self.postMessage({ type: 'result', id: m.id, ok: false, text: 'Error: ' + (e && e.message ? e.message : String(e)), ms: Date.now() - t0 });
  });
};
