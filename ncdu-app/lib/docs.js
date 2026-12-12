// docs.js — DocNode: one documentation value per component, consumed by the UI, the
// autocomplete, the error messages and the model's reference. Derived by default,
// authorable with doc({...}), dynamic with doc(cfg => ({...})).
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).docs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var COMPLETIONS = [
    { prefix: 'where', insert: 'where(pure(f => f.size > 1e8))', doc: 'filter with a JS predicate (runs in the actor)' },
    { prefix: 'bigger', insert: "bigger('500MB')", doc: 'files at least this large (SQL)' },
    { prefix: 'older', insert: "older('90d')", doc: 'not modified since (SQL)' },
    { prefix: 'ext', insert: "ext('mp4','mkv')", doc: 'extension membership (SQL)' },
    { prefix: 'groupBy', insert: "groupBy('ext')", doc: 'fold to {key, bytes, alloc, files}' },
    { prefix: 'orderBy', insert: "orderBy('size','desc')", doc: 'sort' },
    { prefix: 'top', insert: 'top(20)', doc: 'order by size desc and limit' },
    { prefix: 'limit', insert: 'limit(50)', doc: 'bounded result' },
    { prefix: 'explain', insert: 'explain()', doc: 'rows, scanned, bytes, cache — call before reading bytes' },
    { prefix: 'run', insert: 'run()', doc: 'execute and return {rows, total, cached, ms}' },
    { prefix: 'doc', insert: 'doc()', doc: 'the documentation of this exact component' },
    { prefix: 'param', insert: "param('minMB', {type:'range', min:1, max:50000, default:500})", doc: 'declare a slider' },
    { prefix: 'bind', insert: 'bind({minMB: 2000})', doc: 'resolve parameters; returns a new component' },
    { prefix: 'plan', insert: "plan('trash', {expect:{paths:3}})", doc: 'propose a mutation; a human approves it' },
  ];

  function describeIr(n) {
    if (!n) return '';
    switch (n.op) {
      case 'files': return 'files()';
      case 'tree': return 'tree(' + JSON.stringify(n.path) + ')';
      case 'dirs': return 'dirs(' + JSON.stringify(n.path) + ')';
      case 'where':
        if (n.cmp === 'under') return '.under(' + JSON.stringify(n.value) + ')';
        if (n.cmp === 'in' && n.field === 'ext') return '.ext(' + n.value.map(function (x) { return JSON.stringify(x); }).join(', ') + ')';
        if (n.cmp === 'in' && n.field === 'kind') return '.kind(' + n.value.map(function (x) { return JSON.stringify(x); }).join(', ') + ')';
        if (n.field === 'size' && n.cmp === 'gt') return '.bigger(' + n.value + ')';
        if (n.field === 'size' && n.cmp === 'lt') return '.smaller(' + n.value + ')';
        if (n.field === 'mtime' && n.cmp === 'lt') return '.older(…)';
        if (n.field === 'mtime' && n.cmp === 'gt') return '.newer(…)';
        return '.where(' + JSON.stringify(n.field + ' ' + n.cmp + ' ' + JSON.stringify(n.value)) + ')';
      case 'whereJs': return '.where(pure(…))';
      case 'groupBy': return '.groupBy(' + JSON.stringify(typeof n.key === 'string' ? n.key : 'fn') + ')';
      case 'orderBy': return '.orderBy(' + JSON.stringify(n.field) + ', ' + JSON.stringify(n.dir) + ')';
      case 'limit': return '.limit(' + n.n + ')';
      default: return '.' + n.op;
    }
  }

  function summarize(n) {
    var parts = [];
    (function walk(x) { if (!x) return; walk(x.of); parts.push(describeIr(x)); })(n);
    return parts.join('');
  }

  function returnsOf(n) {
    if (!n) return 'rows';
    if (n.op === 'groupBy') return 'Aggregate[] ({key, bytes, alloc, files})';
    if (n.op === 'limit') return 'row[] (' + n.n + ')';
    return 'row[]';
  }

  function derived(component) {
    var ir = component.toIR();
    return {
      summary: summarize(ir),
      details: '',
      params: component.params().schema,
      returns: returnsOf(ir),
      examples: [],
      tags: [],
      seeAlso: [],
      highlights: [],
      completions: COMPLETIONS.slice(),
      cost: component.lastCost || null,
    };
  }

  function merge(base, over) {
    var out = {};
    Object.keys(base).forEach(function (k) { out[k] = base[k]; });
    if (!over || typeof over !== 'object') return out;
    Object.keys(over).forEach(function (k) {
      if (over[k] === undefined) return;
      if (k === 'examples' || k === 'tags' || k === 'seeAlso' || k === 'highlights' || k === 'completions') {
        out[k] = (base[k] || []).concat(over[k] || []);
      } else out[k] = over[k];
    });
    return out;
  }

  function toMarkdown(d) {
    var out = ['### ' + d.summary];
    if (d.details) out.push('', d.details);
    if (d.returns) out.push('', '**returns** ' + d.returns);
    var ps = Object.keys(d.params || {});
    if (ps.length) {
      out.push('', '**parameters**');
      ps.forEach(function (p) {
        var s = d.params[p];
        out.push('- `' + p + '` (' + s.type + (s.unit ? ', ' + s.unit : '') + ') = ' + JSON.stringify(s.default) + (s.doc ? ' — ' + s.doc : ''));
      });
    }
    if (d.examples && d.examples.length) {
      out.push('', '**examples**');
      d.examples.forEach(function (e) { out.push('```js', e, '```'); });
    }
    if (d.highlights && d.highlights.length) {
      out.push('', '**highlights**');
      d.highlights.forEach(function (h) { out.push('- `' + h.path + '` — ' + h.note); });
    }
    if (d.cost) out.push('', '**cost** rows ' + d.cost.rows + ', scanned ' + d.cost.scanned + ', bytes ' + d.cost.bytes + ', cache ' + d.cost.cache);
    return out.join('\n');
  }

  // the compact reference the model reads (≤ 2 KB)
  function toPrompt(d) {
    var lines = [d.summary];
    if (d.returns) lines.push('  → ' + d.returns + (d.cost ? '        cost: rows ' + d.cost.rows + ', bytes ' + d.cost.bytes + ' (' + d.cost.cache + ')' : ''));
    var ps = Object.keys(d.params || {});
    if (ps.length) lines.push('  params: ' + ps.map(function (p) {
      var s = d.params[p];
      return p + ': ' + s.type + '(' + JSON.stringify(s.default) + ')' + (s.doc ? ' — ' + s.doc : '');
    }).join('; '));
    var verbs = (d.completions || []).filter(function (c) { return !c.insert.match(/^doc|^run|^explain|^bind|^param|^plan/); });
    if (verbs.length) lines.push('  ' + verbs.map(function (c) { return c.insert.split('(')[0] + '(' + (c.insert.indexOf('(') >= 0 ? '…' : '') + ')'; }).join(' · '));
    if (d.examples && d.examples.length) lines.push('  examples:\n    ' + d.examples.slice(0, 2).join('\n    '));
    return lines.join('\n').slice(0, 2000);
  }

  function makeDocNode(fields) {
    var d = {};
    Object.keys(fields).forEach(function (k) { d[k] = fields[k]; });
    d.toMarkdown = function () { return toMarkdown(d); };
    d.toPrompt = function () { return toPrompt(d); };
    return d;
  }

  return { derived: derived, merge: merge, make: makeDocNode, toMarkdown: toMarkdown, toPrompt: toPrompt, summarize: summarize, COMPLETIONS: COMPLETIONS };
});
