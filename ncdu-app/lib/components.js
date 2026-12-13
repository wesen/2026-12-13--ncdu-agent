// components.js — the fluent builder: a small grammar of immutable values.
//
// A component is (ir, state). Every method returns a new one. `run()` sends the IR, with
// resolved parameters attached, to the executor — the actor in the app, a local SQLite
// database in the tests. There is no other way to read data.
(function (root, factory) {
  var isNode = typeof module !== 'undefined' && module.exports;
  var irMod = isNode ? require('./ir.js') : (root.NCDU || {}).ir;
  var guardMod = isNode ? require('./guard.js') : (root.NCDU || {}).guard;
  var docsMod = isNode ? require('./docs.js') : (root.NCDU || {}).docs;
  var api = factory(irMod, guardMod, docsMod);
  if (isNode) module.exports = api;
  else (root.NCDU = root.NCDU || {}).components = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (IR, guard, docs) {
  'use strict';

  var ir = IR.ir;

  // ---- '500MB', '90d'
  var BYTE_UNITS = { '': 1, b: 1, k: 1e3, kb: 1e3, m: 1e6, mb: 1e6, g: 1e9, gb: 1e9, t: 1e12, tb: 1e12, kib: 1024, mib: 1048576, gib: 1073741824 };
  function parseBytes(v, argName) {
    if (typeof v === 'number') return v;
    var m = /^\s*([0-9]*\.?[0-9]+)\s*([a-z]*)\s*$/i.exec(String(v));
    if (!m || !(m[2].toLowerCase() in BYTE_UNITS)) throw guard.usageError('TypeError', argName + ' wants a size: a number of bytes or a string like "500MB"; got ' + JSON.stringify(v));
    return Math.round(parseFloat(m[1]) * BYTE_UNITS[m[2].toLowerCase()]);
  }
  function parseAge(v, argName) {
    if (typeof v === 'number') return v;
    var m = /^\s*([0-9]*\.?[0-9]+)\s*(s|m|h|d|w|y)\s*$/i.exec(String(v));
    if (!m) throw guard.usageError('TypeError', argName + ' wants an age like "90d" (s, m, h, d, w, y); got ' + JSON.stringify(v));
    return Math.round(parseFloat(m[1]) * { s: 1, m: 60, h: 3600, d: 86400, w: 604800, y: 31536000 }[m[2].toLowerCase()]);
  }

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }


  // resolved params travel with the IR: the actor must evaluate a predicate with the same
  // configuration the author saw, and the cache key must change when a param changes.
  function withCfg(node, cfg) {
    if (!node) return node;
    var n = Object.assign({}, node);
    if (n.op === 'whereJs') n.cfg = cfg;
    if (n.op === 'groupBy' && n.key && typeof n.key === 'object') n.key = { src: n.key.src || String(n.key), cfg: cfg };
    if (n.of) n.of = withCfg(n.of, cfg);
    return n;
  }

  var RESERVED = ['withActivity', 'under', 'where', 'bigger', 'smaller', 'older', 'newer', 'ext', 'kind', 'groupBy',
    'orderBy', 'top', 'limit', 'map', 'select', 'param', 'bind', 'params', 'doc', 'help', 'explain',
    'run', 'first', 'toIR', 'id', 'cache', 'fresh', 'plan', 'fragment', 'lastCost'];

  var DEFAULT_STATE = { params: {}, bindings: {}, docOverride: null, map: null, select: null, cacheTtl: null, fresh: false };

  function makeRuntime(env) {
    // env: { now(), gen(), exec(ir, opts), explain(ir), plan(op, ir, opts), planApply(token) }
    var fragments = {};
    var installed = {};

    function fragMethods() {
      var out = {};
      Object.keys(installed).forEach(function (name) {
        var f = installed[name];
        Object.keys(f.methods || {}).forEach(function (m) { out[m] = f.methods[m]; });
      });
      return out;
    }

    function make(node, state) {
      var s = {};
      Object.keys(DEFAULT_STATE).forEach(function (k) { s[k] = state && k in state ? state[k] : DEFAULT_STATE[k]; });
      Object.keys(state || {}).forEach(function (k) { s[k] = state[k]; });

      var cmp = {};
      var proxy;
      var lastCost = null;

      function next(n, patch) {
        var st = {};
        Object.keys(s).forEach(function (k) { st[k] = s[k]; });
        Object.keys(patch || {}).forEach(function (k) { st[k] = patch[k]; });
        return make(n, st);
      }
      function resolved() {
        var out = {};
        Object.keys(s.params).forEach(function (k) { out[k] = s.params[k].default; });
        Object.keys(s.bindings).forEach(function (k) { out[k] = s.bindings[k]; });
        return out;
      }
      function irWithCfg() {
        var out = withCfg(node, resolved());
        if (env.snapshot) out.snapshot = env.snapshot;
        if (s.activity) out.activity = true;
        return out;
      }

      if (env.disk) cmp.withActivity = function () {
        if (IR.kindOfSource(node) !== 'dirs') throw new Error('withActivity() needs dirs("/demo").limit(n)');
        return next(node, { activity: true });
      };
      cmp.under = function (path) {
        if (Array.isArray(path)) throw new Error('under(path) takes one subtree. For exact rows use .where("path","in",paths).');
        guard.want('a path string', path, 'under(path)', 'under("/home/manuel")', guard.isStr);
        return next(ir.where(node, 'path', 'under', path));
      };
      cmp.where = function (fn, comparison, value) {
        if (typeof fn === 'string' && (arguments.length === 2 || arguments.length === 3)) {
          if (arguments.length === 2) {
            value = comparison;
            comparison = 'eq';
          } else if (comparison === '=') comparison = 'eq';
          var filtered = ir.where(node, fn, comparison, clone(value));
          var errors = IR.validate(filtered);
          if (errors.length) throw new Error(errors.join(', '));
          return next(filtered);
        }
        if (env.disk) throw new Error('Use .where(field, comparison, value), e.g. .where("name","in",[".venv","node_modules"]). No JavaScript predicates. See help("filters").');
        if (!IR.isPure(fn)) {
          throw guard.usageError('PureRequired',
            'where() takes a pure() predicate: where(pure(f => f.size > 1e8)). A bare function cannot be serialized, hashed or replayed. For a transform on a bounded result use map(pure(...)).',
            { usage: 'where(pure(fn))' });
        }
        return next(ir.whereJs(node, fn));
      };
      cmp.bigger = function (v) { return next(ir.where(node, 'size', 'gt', parseBytes(v, 'bigger(size)'))); };
      cmp.smaller = function (v) { return next(ir.where(node, 'size', 'lt', parseBytes(v, 'smaller(size)'))); };
      cmp.older = function (age) { return next(ir.where(node, 'mtime', 'lt', env.now() - parseAge(age, 'older(age)'))); };
      cmp.newer = function (age) { return next(ir.where(node, 'mtime', 'gt', env.now() - parseAge(age, 'newer(age)'))); };
      cmp.ext = function () {
        var names = Array.prototype.slice.call(arguments).map(function (x) { return String(x).replace(/^\./, '').toLowerCase(); });
        if (!names.length) throw guard.usageError('ArityError', 'ext(...) needs at least one extension; usage: ext("mp4","mkv")');
        return next(ir.where(node, 'ext', 'in', names));
      };
      cmp.kind = function () {
        var kinds = Array.prototype.slice.call(arguments).map(String);
        if (!kinds.length) throw guard.usageError('ArityError', 'kind(...) needs at least one kind; usage: kind("zip","gzip")');
        return next(ir.where(node, 'kind', 'in', kinds));
      };
      cmp.groupBy = function (key) {
        if (typeof key !== 'string' && !IR.isPure(key)) {
          throw guard.usageError('TypeError', 'groupBy(key) wants a field name or pure(fn); got ' + typeof key + ' — usage: groupBy("ext")');
        }
        return next(ir.groupBy(node, typeof key === 'string' ? key : { src: key.src, cfg: resolved() }));
      };
      cmp.orderBy = function (field, dir) {
        guard.want('a field name', field, 'orderBy(field, dir)', 'orderBy("size","desc")', guard.isStr);
        return next(ir.orderBy(node, field, dir === 'asc' ? 'asc' : 'desc'));
      };
      cmp.top = function (n) {
        guard.want('a positive number', n, 'top(n)', 'top(20)', function (v) { return guard.isNum(v) && v > 0; });
        return next(ir.limit(ir.orderBy(node, IR.kindOfSource(node) === 'grouped' ? 'bytes' : 'size', 'desc'), Math.min(n, 5000)));
      };
      cmp.limit = function (n) {
        guard.want('a positive number', n, 'limit(n)', 'limit(50)', function (v) { return guard.isNum(v) && v > 0; });
        return next(ir.limit(node, Math.min(n, 5000)));
      };
      cmp.map = function (fn) {
        var f = IR.isPure(fn) ? fn : { __pure: true, src: String(fn) };
        return next(node, { map: f });
      };
      cmp.select = function () {
        var fields = Array.prototype.slice.call(arguments);
        if (!fields.length) throw guard.usageError('ArityError', 'select(...) needs field names; usage: select("path","size")');
        return next(node, { select: fields });
      };
      cmp.param = function (name, spec) {
        guard.want('a name', name, 'param(name, spec)', "param('minMB', {type:'range', min:1, max:50000, default:500})", guard.isStr);
        var p = Object.assign({ type: 'number', default: 0 }, spec || {});
        if (p.type === 'select' && !Array.isArray(p.options)) throw guard.usageError('TypeError', 'param(' + JSON.stringify(name) + ') is a select and needs options: [...]');
        if (p.type === 'range' && (p.min == null || p.max == null)) throw guard.usageError('TypeError', 'param(' + JSON.stringify(name) + ') is a range and needs min and max');
        var params = {};
        Object.keys(s.params).forEach(function (k) { params[k] = s.params[k]; });
        params[name] = p;
        return next(node, { params: params });
      };
      cmp.bind = function (values) {
        Object.keys(values || {}).forEach(function (k) {
          if (!s.params[k]) throw guard.usageError('UnknownParam', 'bind({' + k + '}) names an undeclared parameter; declared: ' + (Object.keys(s.params).join(', ') || '(none)'));
        });
        var bindings = {};
        Object.keys(s.bindings).forEach(function (k) { bindings[k] = s.bindings[k]; });
        Object.keys(values || {}).forEach(function (k) { bindings[k] = values[k]; });
        return next(node, { bindings: bindings });
      };
      cmp.params = function () {
        var schema = {};
        Object.keys(s.params).forEach(function (k) { schema[k] = Object.assign({}, s.params[k]); });
        return { schema: schema, values: resolved(), component: proxy };
      };
      cmp.doc = function (arg) {
        if (arg === undefined) {
          var d = docs.derived(proxy, env.disk);
          if (typeof s.docOverride === 'function') d = docs.merge(d, s.docOverride({ params: resolved(), ir: node, gen: env.gen(), cost: lastCost }));
          else if (s.docOverride) d = docs.merge(d, s.docOverride);
          return docs.make(d);
        }
        if (typeof arg === 'function') return next(node, { docOverride: arg });
        if (typeof arg === 'string') return next(node, { docOverride: Object.assign({}, s.docOverride || {}, { details: arg }) });
        if (typeof arg === 'object' && arg) return next(node, { docOverride: Object.assign({}, s.docOverride || {}, arg) });
        throw guard.usageError('TypeError', 'doc() takes nothing, a string, an object or a function; got ' + typeof arg);
      };
      cmp.help = function () { return cmp.doc().toMarkdown(); };
      cmp.explain = function () { return Promise.resolve(env.explain(irWithCfg())); };
      cmp.run = function (opts) {
        var o = Object.assign({ cacheTtl: s.cacheTtl, fresh: s.fresh }, opts || {});
        return Promise.resolve(env.exec(irWithCfg(), o)).then(function (r) {
          var rows = r.rows || [];
          if (s.map) {
            /* eslint-disable no-new-func */
            var fn = new Function('return (' + s.map.src + ')')();
            rows = rows.map(fn);
          }
          if (s.select) {
            rows = rows.map(function (row) {
              var out = {};
              s.select.forEach(function (f) { out[f] = row[f]; });
              return out;
            });
          }
          lastCost = r.explain || { rows: rows.length, scanned: r.scanned != null ? r.scanned : rows.length, bytes: 0, cache: r.cached ? 'hit' : 'miss' };
          return { rows: rows, total: r.total != null ? r.total : rows.length, cached: !!r.cached, ms: r.ms || 0, explain: r.explain || null };
        });
      };
      cmp.first = function () { return cmp.limit(1).run().then(function (r) { return r.rows[0] || null; }); };
      cmp.toIR = function () { return clone(irWithCfg()); };
      cmp.id = function () { return IR.id(irWithCfg()); };
      cmp.cache = function (ttl) { return next(node, { cacheTtl: ttl }); };
      cmp.fresh = function () { return next(node, { fresh: true }); };
      cmp.plan = function (op, opts) {
        if (['trash', 'tag', 'untag', 'quarantine', 'forget'].indexOf(op) < 0) {
          throw guard.usageError('UnknownOp', 'plan(op) wants one of trash, tag, untag, quarantine, forget; got ' + JSON.stringify(op));
        }
        return env.plan(op, irWithCfg(), opts || {});
      };
      cmp.fragment = function (name) {
        if (!fragments[name]) throw guard.usageError('UnknownFragment', 'no fragment ' + JSON.stringify(name) + '; defined: ' + (Object.keys(fragments).join(', ') || '(none)'));
        installed[name] = fragments[name];
        return make(node, s);
      };

      var fm = fragMethods();
      Object.keys(fm).forEach(function (m) {
        if (cmp[m]) throw guard.usageError('FragmentConflict', 'a fragment would redefine ' + m + '(); fragments may only add verbs');
        cmp[m] = function () { return fm[m].apply(proxy, arguments); };
      });

      Object.defineProperty(cmp, 'lastCost', { get: function () { return lastCost; }, enumerable: false });
      proxy = guard.guard(cmp, { name: docs.summarize(node), methods: Object.keys(cmp).concat(['lastCost']), example: 'limit(20).run()' });
      return proxy;
    }

    var runtime = {
      files: function (path) {
        return arguments.length ? runtime.tree(path) : make(ir.files(), null);
      },
      tree: function (path) {
        guard.want('a path', path, 'tree(path)', 'tree("/home/manuel")', guard.isStr);
        return make(ir.tree(path), null);
      },
      dirs: function (path) {
        guard.want('a path', path, 'dirs(path)', 'dirs("/home/manuel")', guard.isStr);
        return make(ir.dirs(path), null);
      },
      pure: IR.pure,
      fragments: {
        define: function (name, spec) {
          var f = Object.assign({ name: name, methods: {}, attributes: {}, doc: {}, requires: [] }, spec || {});
          Object.keys(f.methods || {}).forEach(function (m) {
            if (RESERVED.indexOf(m) >= 0) throw guard.usageError('FragmentConflict', 'fragment ' + JSON.stringify(name) + ' would redefine ' + m + '(); a fragment may only add verbs, never change an existing one');
          });
          fragments[name] = f;
          return runtime.fragments;
        },
        use: function (name) {
          if (!fragments[name]) throw guard.usageError('UnknownFragment', 'no fragment ' + JSON.stringify(name) + '; defined: ' + (Object.keys(fragments).join(', ') || '(none)'));
          installed[name] = fragments[name];
          return fragments[name];
        },
        install: function (name) {
          var f = typeof name === 'string' ? fragments[name] : name;
          if (!f) throw guard.usageError('UnknownFragment', 'install(fragment): no such fragment ' + String(name));
          installed[f.name] = f;
          return runtime;
        },
        doc: function (name) {
          var f = fragments[name];
          if (!f) throw guard.usageError('UnknownFragment', 'no fragment ' + JSON.stringify(name));
          return docs.make({ summary: 'fragment ' + f.name, details: f.doc.details || '', params: {}, returns: Object.keys(f.methods).join(', '), examples: [], tags: f.doc.tags || [], seeAlso: [], highlights: [], completions: [], cost: null });
        },
        defined: function () { return Object.keys(fragments); },
      },
    };
    if (env.disk) {
      runtime.help = docs.help;
      runtime.source = function (name) {
        function select(snapshot) {
          var r = makeRuntime(Object.assign({}, env, {snapshot: snapshot}));
          return {files: r.files, dirs: r.dirs, tree: r.tree};
        }
        return {
          latest: function () { return select({source: name}); },
          at: function (gen) {
            if (!Number.isSafeInteger(gen) || gen < 1) throw new Error('Expected a generation number');
            return select({source: name, gen: gen});
          },
        };
      };
    }
    return runtime;
  }

  return { makeRuntime: makeRuntime, parseBytes: parseBytes, parseAge: parseAge, withCfg: withCfg };
});
