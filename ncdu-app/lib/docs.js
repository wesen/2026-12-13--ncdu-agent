// docs.js — DocNode: one documentation value per component, consumed by the UI, the
// autocomplete, the error messages and the model's reference. Derived by default,
// authorable with doc({...}), dynamic with doc(cfg => ({...})).
(function (root, factory) {
  var api = factory(typeof module !== 'undefined' && module.exports ? require('./ir.js') : root.NCDU.ir);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).docs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (IR) {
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
        return '.where(' + [n.field, n.cmp, n.value].map(function (x) { return JSON.stringify(x); }).join(', ') + ')';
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
    return parts.join('') + (n && n.activity ? '.withActivity()' : '');
  }

  function returnsOf(n) {
    if (!n) return 'rows';
    if (n.op === 'groupBy') return 'Aggregate[] ({key, bytes, alloc, files})';
    if (n.op === 'limit') return 'row[] (' + n.n + ')';
    return 'row[]';
  }

  // The disk worker, Docs panel and prompt examples use these same recipes.
  var recipes = {
    cleanup: 'const q = dirs("/demo").where("name","in",["node_modules",".venv"]).orderBy("alloc","desc").limit(10).withActivity()\nreturn ui.preview({title:"Cleanup",blocks:[ui.table(q)]})',
    'directory-table': 'return ui.preview({title:"Directories",blocks:[ui.table(dirs("/demo").top(10),{columns:["path","alloc","nfiles"]})]})',
    'directory-activity': 'return await dirs("/demo").orderBy("alloc","desc").limit(3).withActivity().run()',
    'largest-files': 'return await files().top(5).run()',
    paths: 'const paths = ["/demo/a","/demo/b"]\nreturn await dirs("/demo").where("path","in",paths).orderBy("alloc","desc").run()',
    filters: 'return await files().where("size","gt",1000000).top(5).run()',
    groups: 'const q = files().groupBy("ext").orderBy("alloc","desc").limit(5)\nreturn ui.preview({title:"Extensions",blocks:[ui.table(q)]})',
  };
  var topics = {
    snapshots: ['Use return fx.overview() for status, snapshots and errors together. Await fx.snapshots() to list published uploads. source("laptop").latest().files() follows one source. source("laptop").at(7).dirs("/demo") pins a generation in a query or tile. Plain queries and fx.stat use the highest completed generation.'],
    files: ['files() selects all indexed file entries. files(path) and tree(path) select a subtree. Fields: ' + IR.STRUCTURED_FIELDS.entries.join(', ') + '. .top(n) sorts by size. For allocated bytes use .orderBy("alloc","desc").limit(n).', 'largest-files'],
    dirs: ['dirs("/demo") selects a directory and descendants. Fields: ' + IR.STRUCTURED_FIELDS.dirs.join(', ') + '. Overlapping directories double count. For last modified use .limit(n).withActivity().', 'directory-activity'],
    filters: ['.where(field, comparison, value) before limit. For equality use .where("depth", 2), "=", or "eq". Comparisons: ' + IR.CMPS.join(', ') + '. Use an array for in. No JS predicates. .under(path) for one subtree.', 'filters'],
    paths: ['Multiple directories or exact paths: .where("path","in",paths). One directory: .where("path","eq",path). .under(path) includes descendants. Membership does not preserve array order. Use .orderBy("alloc","desc") to rank by allocation. Use absolute /demo paths. .at() is unavailable.', 'paths'],
    groups: ['Group files by ext, kind or parent and dirs by parent. Grouped fields: ' + IR.STRUCTURED_FIELDS.grouped.join(', ') + '. The group label is key. File sums count repeated hard links.', 'groups'],
    activity: ['Last modified file in each directory subtree: .limit(n).withActivity() adds oldestFileMtime, newestFileMtime (Unix seconds), newestFilePath. Empty means null. Sort and filter directory fields before enrichment. fx.modified(mtime, asOfSeconds) returns date (UTC) and daysSinceModification. Omit asOfSeconds for now. A null mtime stays unknown. File dates do not establish creation time or last use. Rank first, then enrich a narrow selection.', 'directory-activity'],
    tiles: ['Return ui.preview({title,subtitle,blocks}) directly. ui.table(q) chooses columns. Use ui.table(q,{columns}) for custom fields. Pass a query before .run(). The preview already runs it and reports rows and totals. ui.validate(spec) checks shape locally. Preview checks live bindings. Only the owner saves. See ui.specDoc() for block kinds.', 'directory-table'],
    limits: ['Metadata only. No bytes, shell, JS predicates in SQL, writes or persistent worker state. fx.status() reports index state, fx.errors() reports scan errors, fx.stat(path) reads one entry. Use await for all fx calls. (await fx.status()).totals.scanned===2 means partial. .run() returns rows (up to 5000), total before final limit, ms and explain.'],
  };
  var aliases = { where:'filters', under:'paths', at:'paths', tree:'files', groupBy:'groups', withActivity:'activity', 'ui.preview':'tiles', 'ui.table':'tiles', limitations:'limits' };
  function help(topic) {
    if (!topic) return 'Private disk index. Use return help("topic"), help.search("last modified"), help.examples("cleanup") or dirs("/demo").help().\n' +
      Object.keys(topics).map(function (k) { return k + ' — ' + topics[k][0].split('. ')[0]; }).join('\n');
    if (topic === 'examples') return Object.keys(recipes).join(', ');
    if (Object.hasOwn(aliases, topic)) topic = aliases[topic];
    if (!Object.hasOwn(topics, topic)) return 'Topics: ' + Object.keys(topics).join(', ');
    var t = topics[topic];
    return t[0] + (t[1] ? '\n' + recipes[t[1]] : '');
  }
  help.examples = function (key) {
    return Object.hasOwn(recipes, key) ? recipes[key] : help('examples');
  };
  help.search = function (text) {
    var terms = text.toLowerCase().split(/\s+/);
    return Object.keys(topics).filter(function (k) {
      var body = (k + ' ' + help(k)).toLowerCase();
      return terms.every(function (word) { return body.includes(word); });
    });
  };

  function derived(component, disk) {
    var ir = component.toIR();
    if (disk) {
      var kind = IR.kindOfSource(ir);
      var topic = { entries: 'files', grouped: 'groups', dirs: 'dirs' }[kind];
      var verbs = COMPLETIONS.filter(function (c) {
        if (['where', 'plan', 'param', 'bind'].includes(c.prefix)) return false;
        if (['older','ext'].includes(c.prefix)) return kind === 'entries';
        if (['bigger','groupBy'].includes(c.prefix)) return kind !== 'grouped';
        return true;
      }).map(function (c) {
        if (c.prefix === 'groupBy' && kind === 'dirs') return {prefix:'groupBy',insert:'groupBy("parent")',doc:'group directories by parent'};
        if (c.prefix === 'top' && kind === 'grouped') return {prefix:'top',insert:'top(5)',doc:'order by bytes desc and limit'};
        return c;
      });
      var field = kind === 'grouped' ? 'key' : 'name';
      verbs.unshift({ prefix: 'where', insert: 'where("' + field + '","eq","example")', doc: topics.filters[0] });
      if (kind === 'dirs') verbs.push({prefix:'withActivity', insert:'withActivity()', doc:topics.activity[0]});
      return {
        summary: summarize(ir), details: topics[topic][0] + '\n' + topics.filters[0],
        params: component.params().schema, returns: kind + '[] (' + IR.fields(ir).join(', ') + ')',
        examples: [recipes[topics[topic][1]]], completions: verbs, cost: component.lastCost,
        tags: [], highlights: [], seeAlso: ['paths','tiles','limits']
      };
    }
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

  return { help: help, topics: Object.keys(topics), derived: derived, merge: merge, make: makeDocNode, toMarkdown: toMarkdown, toPrompt: toPrompt, summarize: summarize, COMPLETIONS: COMPLETIONS };
});
