// spec.js — a tile is data. This is the only thing that decides whether a tile renders.
// Strict, bounded, versioned, and it never guesses: an issue names the fix.
(function (root, factory) {
  var isNode = typeof module !== 'undefined' && module.exports;
  var guardMod = isNode ? require('./guard.js') : (root.NCDU || {}).guard;
  var api = factory(guardMod, isNode ? require('./ir.js') : (root.NCDU || {}).ir);
  if (isNode) module.exports = api;
  else (root.NCDU = root.NCDU || {}).spec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (guard, IR) {
  'use strict';

  var MAX_BLOCKS = 8, MAX_SPEC = 64 * 1024, MAX_INLINE_ROWS = 200, MAX_TABLE = 2000;
  // Existing worker response and table display budgets, shared with replay.
  var MAX_RESULT = 9000, MAX_COLUMNS = 8;
  var FORMATS = ['bytes', 'count', 'pct', 'ms', 'date', 'ago', 'duration', 'ratio', 'raw', 'auto'];
  var TONES = ['neutral', 'good', 'warn', 'bad', 'muted'];
  var ICONS = ['chart', 'film', 'folder', 'disk', 'shield', 'clock', 'list', 'alert', 'spark'];

  // kind → what it needs and what it may carry
  var BLOCKS = {
    stats: { bind: 'scalar[]', fields: ['items'] },
    stat: { bind: 'scalar', fields: ['label', 'delta', 'unit'] },
    table: { bind: 'rows', fields: ['columns', 'sort', 'limit', 'verify', 'actions', 'rowHref'] },
    list: { bind: 'rows', fields: ['label', 'value', 'secondary', 'limit'] },
    tree: { bind: 'rows', fields: ['maxDepth', 'sort', 'label', 'value'] },
    bar: { bind: 'rows', fields: ['map', 'limit', 'showValue'] },
    histogram: { bind: 'rows', fields: ['map'] },
    spark: { bind: 'rows', fields: ['map', 'maxPoints'] },
    timeline: { bind: 'rows', fields: ['map', 'annotate'] },
    treemap: { bind: 'rows', fields: ['map', 'maxCells', 'onPick'] },
    verdicts: { bind: 'rows', fields: ['group', 'map'] },
    keyvals: { bind: 'any', fields: ['keys'] },
    markdown: { bind: 'none', fields: ['text'] },
    query: { bind: 'any', fields: ['show'] },
    actions: { bind: 'none', fields: ['buttons'] },
    divider: { bind: 'none', fields: [] },
  };

  var SELECTORS = ['count', 'sum', 'max', 'min', 'first', 'median', 'distinct'];

  function parseSelector(sel) {
    if (typeof sel !== 'string') return null;
    var m = /^([a-z]+)\(([A-Za-z0-9_]*)\)$/.exec(sel.trim());
    if (m) {
      if (SELECTORS.indexOf(m[1]) < 0) return { bad: true, why: 'unknown selector "' + m[1] + '"' };
      if (m[1] !== 'count' && !m[2]) return { bad: true, why: m[1] + '(field) needs a field' };
      return { fn: m[1], field: m[2] || null };
    }
    if (/^[A-Za-z0-9_]+$/.test(sel)) return { fn: 'first', field: sel };
    return { bad: true, why: 'not a selector' };
  }

  function bindKind(b) {
    if (!b || typeof b !== 'object') return null;
    if (typeof b.q === 'string') return 'q-as-string';
    if (b.q && typeof b.q === 'object') return 'q';
    if (typeof b.saved === 'string' && b.saved) return 'saved';
    if (Array.isArray(b.rows)) return 'rows';
    if ('value' in b) return 'value';
    return null;
  }

  function validate(spec, opts) {
    opts = opts || {};
    var issues = [];
    var out = {};
    var push = function (path, code, message, fix, severity) {
      issues.push({ path: path, code: code, message: message, fix: fix || '', severity: severity || 'error' });
    };

    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      return { ok: false, spec: null, issues: [{ path: '', code: 'not_an_object', message: 'a tile spec is a JSON object', fix: '{ "v": 1, "title": "…", "blocks": [ … ] }', severity: 'error' }] };
    }
    var size = JSON.stringify(spec).length;
    if (size > MAX_SPEC) push('', 'too_large', 'spec is ' + Math.round(size / 1024) + ' KB', 'max ' + (MAX_SPEC / 1024) + ' KB: split the tile', 'error');

    if (spec.v !== 1) push('v', 'unknown_version', 'v: ' + JSON.stringify(spec.v), 'this build renders v: 1', 'error');
    var title = typeof spec.title === 'string' ? spec.title.trim() : '';
    if (!title) push('title', 'missing_title', 'title is required', '1–80 characters, one line', 'error');
    else if (title.length > 80 || /\n/.test(title)) push('title', 'bad_title', 'title is ' + title.length + ' chars', '1–80 characters, one line', 'error');
    if (spec.subtitle != null && String(spec.subtitle).length > 140) push('subtitle', 'bad_subtitle', 'subtitle is too long', 'max 140 characters', 'error');
    if (spec.icon != null && ICONS.indexOf(spec.icon) < 0) push('icon', 'bad_icon', 'icon ' + JSON.stringify(spec.icon) + ' is not known', 'one of ' + ICONS.join(', '), 'warn');

    var blocks = Array.isArray(spec.blocks) ? spec.blocks : null;
    if (!blocks || !blocks.length) push('blocks', 'no_blocks', 'a tile needs at least one block', 'blocks: [{ kind: "stats", … }]', 'error');
    if (blocks && blocks.length > MAX_BLOCKS) push('blocks', 'too_many', blocks.length + ' blocks', 'max ' + MAX_BLOCKS + '; merge with "stats" or split the tile', 'error');

    var literalOnly = true;
    var cleaned = [];
    (blocks || []).forEach(function (b, i) {
      var at = 'blocks[' + i + ']';
      if (!b || typeof b !== 'object') { push(at, 'not_an_object', 'block is not an object', 'a block is a JSON object with "kind"', 'error'); return; }
      var def = BLOCKS[b.kind];
      if (!def) {
        var near = guard.nearest(String(b.kind || ''), Object.keys(BLOCKS));
        push(at + '.kind', 'unknown_kind', 'kind ' + JSON.stringify(b.kind) + (near ? ' — did you mean "' + near + '"?' : ''), 'known: ' + Object.keys(BLOCKS).join(', '), 'error');
        cleaned.push(Object.assign({ kind: b.kind, __invalid: true }, b));
        return;
      }
      var bb = { kind: b.kind };
      Object.keys(b).forEach(function (k) { if (k !== 'kind') bb[k] = b[k]; });

      var span = b.span == null ? 12 : b.span;
      if (!(span > 0 && span <= 12)) push(at + '.span', 'too_wide', 'span ' + JSON.stringify(b.span), 'grid is 12 columns', 'error');
      bb.span = Math.max(1, Math.min(12, Number(span) || 12));
      if (b.title != null && String(b.title).length > 60) push(at + '.title', 'bad_title', 'block title is too long', 'max 60 characters', 'error');
      if (b.format != null && FORMATS.indexOf(b.format) < 0) push(at + '.format', 'bad_format', 'format ' + JSON.stringify(b.format), 'one of ' + FORMATS.join(', '), 'error');
      if (b.tone != null && TONES.indexOf(b.tone) < 0) push(at + '.tone', 'bad_tone', 'tone ' + JSON.stringify(b.tone), 'one of ' + TONES.join(', '), 'error');

      // ---- binding
      if (def.bind !== 'none' && b.kind !== 'stats') {
        var bk = bindKind(b.bind);
        if (!bk) push(at + '.bind', 'missing_bind', b.kind + ' has no bind', 'bind: { q } | { saved } | { rows } | { value }', 'error');
        else if (bk === 'q-as-string') push(at + '.bind.q', 'bad_bind_shape', 'bind.q is a string, not a query', 'pass the component or its IR: { q: files().top(5) } or { q: q.toIR() }', 'error');
        else {
          if (def.bind === 'scalar' && (bk === 'rows' || bk === 'q' || bk === 'saved')) {
            // a bind returning rows is fine for a scalar if `field` is a selector
            if (!b.field) push(at + '.bind', 'bad_bind_shape', b.kind + ' needs a scalar bind or a field selector', 'add "field": "sum(bytes)"');
          }
          if (bk === 'rows') {
            if (b.bind.rows.length > MAX_INLINE_ROWS) push(at + '.bind.rows', 'too_many_rows', b.bind.rows.length + ' inline rows', 'max ' + MAX_INLINE_ROWS + ': aggregate first', 'error');
            if (JSON.stringify(b.bind.rows).length > 32 * 1024) push(at + '.bind.rows', 'too_large', 'inline rows are over 32 KB', 'aggregate first', 'error');
          }
        }
        if (bk !== 'value' && bk !== 'rows') literalOnly = false;
      }
      if (b.kind === 'stats') {
        if (!Array.isArray(b.items) || !b.items.length) push(at + '.items', 'no_items', 'stats needs items', '[{ label, bind, field }]', 'error');
        else if (b.items.length > 6) push(at + '.items', 'too_many', b.items.length + ' stats', 'max 6', 'error');
        (b.items || []).forEach(function (it, j) {
          if (!it || typeof it !== 'object') return;
          if (!it.label) push(at + '.items[' + j + '].label', 'missing_label', 'stat has no label', 'label: "Total"', 'error');
          if (!bindKind(it.bind)) push(at + '.items[' + j + '].bind', 'missing_bind', 'stat "' + (it.label || j) + '" has no bind', 'bind: { saved } with a field selector', 'error');
          if (!it.field) push(at + '.items[' + j + '].field', 'missing_field', 'stat "' + (it.label || j) + '" has no field selector', 'field: "sum(bytes)"', 'error');
          var sel = parseSelector(it.field);
          if (sel && sel.bad) push(at + '.items[' + j + '].field', 'bad_field', 'field ' + JSON.stringify(it.field) + ' — ' + sel.why, 'selectors: ' + SELECTORS.join('(·), ') + '(·)');
          if (bindKind(it.bind) !== 'value') literalOnly = false;
        });
      }
      if (b.kind === 'stat') {
        // a stat that binds rows must say which number it wants — otherwise the renderer
        // silently shows whatever the selector failed to produce
        if (bindKind(b.bind) !== 'value' && !b.field) push(at + '.field', 'missing_field', 'stat has no field selector', 'field: "sum(bytes)"');
        if (b.field) {
          var s1 = parseSelector(b.field);
          if (s1 && s1.bad) push(at + '.field', 'bad_field', 'field ' + JSON.stringify(b.field) + ' — ' + s1.why, 'selectors: ' + SELECTORS.join('(·), ') + '(·)');
        }
      }

      // ---- kind-specific
      if (b.kind === 'table') {
        if (opts.disk && b.bind && b.bind.q && Array.isArray(b.columns)) {
          var fields = IR.fields(b.bind.q);
          b.columns.forEach(function (column) {
            if (!fields.includes(column)) push(at + '.columns', 'unknown_column',
              'Unknown column ' + JSON.stringify(column) + '. Available: ' + fields.join(', '));
          });
        }
        if (!Array.isArray(b.columns) || !b.columns.length) push(at + '.columns', 'no_columns', 'table needs columns', 'columns: ["path","size"]', 'warn');
        if (b.columns && b.columns.length > MAX_COLUMNS) push(at + '.columns', 'too_many', 'too many columns', 'max ' + MAX_COLUMNS, 'error');
        var lim = b.limit == null ? 50 : b.limit;
        if (!(lim > 0 && lim <= MAX_TABLE)) push(at + '.limit', 'bad_limit', 'limit ' + JSON.stringify(b.limit), '1..' + MAX_TABLE, 'error');
        bb.limit = Math.max(1, Math.min(MAX_TABLE, Number(lim) || 50));
        if (b.actions && b.actions.length > 4) push(at + '.actions', 'too_many', 'too many actions', 'max 4', 'error');
        (b.actions || []).forEach(function (a, j) {
          if (a.open && !(Array.isArray(a.open) && a.open.length === 2)) push(at + '.actions[' + j + '].open', 'bad_template', 'open wants [view, "{{row.path}}"]', 'open: ["inspector","{{row.path}}"]', 'error');
        });
      }
      if (b.kind === 'bar' || b.kind === 'histogram' || b.kind === 'spark' || b.kind === 'timeline' || b.kind === 'treemap' || b.kind === 'verdicts') {
        var need = { bar: ['label', 'value'], histogram: ['from', 'to', 'count'], spark: ['x', 'y'], timeline: ['gen', 'bytes'], treemap: ['path', 'value'], verdicts: ['label', 'value'] }[b.kind];
        if (!b.map || typeof b.map !== 'object') push(at + '.map', 'missing_map', b.kind + ' needs an explicit field map', 'map: { ' + need.map(function (n) { return n + ': "…"'; }).join(', ') + ' }', 'error');
        else need.forEach(function (n) { if (!b.map[n]) push(at + '.map.' + n, 'bad_map', b.kind + ' needs map.' + n, 'map: { ' + need.join(', ') + ' }', 'error'); });
      }
      if (b.kind === 'markdown') {
        if (!b.text) push(at + '.text', 'missing_text', 'markdown needs text', 'text: "…"', 'error');
        else if (String(b.text).length > 4096) push(at + '.text', 'too_large', 'markdown text is too long', 'max 4096 characters', 'error');
      }
      if (b.kind === 'actions') {
        if (!Array.isArray(b.buttons) || !b.buttons.length) push(at + '.buttons', 'no_buttons', 'actions needs buttons', '[{ label, plan|ask|open }]', 'error');
        if (b.buttons && b.buttons.length > 4) push(at + '.buttons', 'too_many', 'too many buttons', 'max 4', 'error');
        (b.buttons || []).forEach(function (bt, j) {
          var how = ['plan', 'ask', 'open'].filter(function (k) { return bt && bt[k] != null; });
          if (how.length !== 1) push(at + '.buttons[' + j + ']', 'bad_button', 'a button does exactly one of plan, ask, open', '{ label: "Plan a cleanup", plan: { op: "trash", of: … } }', 'error');
        });
      }
      if (b.kind === 'query' && b.show && !Array.isArray(b.show)) push(at + '.show', 'bad_show', 'show wants an array', 'show: ["ir","explain"]', 'warn');
      cleaned.push(bb);
    });

    if (literalOnly && cleaned.length) push('blocks', 'literal_only', 'every number in this tile is a literal: there is no query behind it', 'use bind: { q } or { saved } so the tile can be explained and refreshed', 'warn');

    if (spec.refresh && spec.refresh.on && ['manual', 'gen', 'live'].indexOf(spec.refresh.on) < 0) {
      push('refresh.on', 'bad_refresh', 'refresh.on ' + JSON.stringify(spec.refresh.on), 'manual | gen | live', 'error');
    }

    out.v = 1;
    out.title = title;
    out.subtitle = spec.subtitle || '';
    out.icon = spec.icon || 'chart';
    out.kind = spec.kind === 'report' ? 'report' : 'tile';
    out.refresh = { on: (spec.refresh && spec.refresh.on) || 'gen', ttl: Number((spec.refresh && spec.refresh.ttl) || 30) };
    out.grid = { cols: 12, density: (spec.grid && spec.grid.density) || 'comfortable' };
    out.blocks = cleaned;
    if (spec.id) out.id = spec.id;

    var errors = issues.filter(function (i) { return i.severity === 'error'; });
    return { ok: errors.length === 0, spec: out, issues: issues };
  }

  function docNode(disk) {
    var example = disk
      ? 'return ui.preview({title:"Big files",blocks:[ui.table(files().top(5))]})'
      : 'ui.tile({ v: 1, title: "Big files", blocks: [{ kind: "table", bind: { saved: "big" }, columns: ["path","size"] }] })';
    return {
      summary: 'tile spec v1',
      details: 'A tile is JSON: {v:1, title, blocks:[{kind, span, bind, …}]}. Every block binds to a query; there is no HTML and no expression language.',
      params: {},
      returns: 'a rendered tile',
      examples: [example],
      tags: ['ui'],
      seeAlso: ['reference/02-tile-ui-dsl-reference.md'],
      highlights: [],
      completions: Object.keys(BLOCKS).map(function (k) { return { prefix: k, insert: k, doc: BLOCKS[k].bind + ' ← ' + BLOCKS[k].fields.join(', ') }; }),
      cost: null,
      toPrompt: function () {
        return ['tile spec v1', '  title, icon, subtitle, refresh{on,ttl}, blocks[1..8]',
          '  blocks: ' + Object.keys(BLOCKS).join(' '), '  binds: {q} {saved} {rows≤200} {value}',
          '  selectors: ' + SELECTORS.join('(·) '),
          '  formats: ' + FORMATS.join(' '), '  tones: ' + TONES.join(' '),
          '  example: ' + example].join('\n');
      },
      toMarkdown: function () { return this.toPrompt(); },
    };
  }

  return { validate: validate, BLOCKS: BLOCKS, FORMATS: FORMATS, TONES: TONES, ICONS: ICONS, SELECTORS: SELECTORS,
    parseSelector: parseSelector, bindKind: bindKind, doc: docNode, MAX_BLOCKS: MAX_BLOCKS, MAX_TABLE: MAX_TABLE, MAX_RESULT: MAX_RESULT, MAX_COLUMNS: MAX_COLUMNS };
});
