// tile.js — a spec becomes UI. The renderer is pure: it never fetches. Data arrives from
// one batched q.runMany, keyed by block, and every block renders independently so one
// broken block cannot blank a tile.
(function (root) {
  var N = (root.NCDU = root.NCDU || {});
  var h = N.h, fmt = N.fmt.fmt, bytes = N.fmt.bytes, count = N.fmt.count;

  // ---- aggregate selectors: sum(bytes), count(), first(path) …
  function applySelector(rows, sel) {
    var p = N.spec.parseSelector(sel);
    if (!p || p.bad) return null;
    var f = p.field;
    var nums = function () { return rows.map(function (r) { return Number(r[f]); }).filter(function (n) { return isFinite(n); }); };
    switch (p.fn) {
      case 'count': return rows.length;
      case 'sum': return nums().reduce(function (a, b) { return a + b; }, 0);
      case 'max': return nums().length ? Math.max.apply(null, nums()) : null;
      case 'min': return nums().length ? Math.min.apply(null, nums()) : null;
      case 'median': { var s = nums().sort(function (a, b) { return a - b; }); return s.length ? s[Math.floor(s.length / 2)] : null; }
      case 'distinct': return Object.keys(rows.reduce(function (m, r) { m[String(r[f])] = 1; return m; }, {})).length;
      default: return rows.length ? rows[0][f] : null;
    }
  }

  function bindId(prefix, i) { return prefix + ':' + i; }

  // ---- collect binds, run them in one call
  function bindsOf(spec) {
    var binds = [], map = {};
    (spec.blocks || []).forEach(function (b, i) {
      if (b.kind === 'stats') {
        (b.items || []).forEach(function (it, j) {
          var id = bindId('b' + i, j);
          binds.push(Object.assign({ id: id }, bindOf(it.bind)));
          map[id] = { block: i, item: j };
        });
      } else if (b.bind) {
        var id2 = bindId('b' + i, 0);
        binds.push(Object.assign({ id: id2 }, bindOf(b.bind)));
        map[id2] = { block: i };
      }
    });
    return { binds: binds, map: map };
  }
  function bindOf(b) {
    if (!b) return {};
    if (b.q) return { ir: b.q };
    if (b.saved) return { saved: b.saved };
    if (b.rows) return { rows: b.rows };
    if ('value' in b) return { value: b.value };
    return {};
  }

  function fetchData(spec) {
    var bs = bindsOf(spec);
    if (!bs.binds.length) return Promise.resolve({ byBind: {}, log: [] });
    return N.bridge.call('q.runMany', { binds: bs.binds }).then(function (r) {
      var byBind = {};
      (r.results || []).forEach(function (x) { byBind[x.id] = x; });
      return { byBind: byBind, map: bs.map };
    });
  }

  // ---- small components
  function chip(text, tone) { return h('span.chip' + (tone ? '.' + tone : ''), text); }
  function staleTag(x) {
    if (!x) return null;
    if (x.error) return chip(x.error, 'bad');
    return h('span.stale', (x.cached ? 'cached' : (x.ms || 0) + ' ms') + (x.explain?.partial ? ' · partial scan' : '') + (x.total != null && x.rows && x.rows.length !== x.total ? ' · ' + count(x.total) + ' total' : ''));
  }

  function statBlock(b, data) {
    var items = (b.items || []).map(function (it, j) {
      var x = data[bindId('b' + b.__i, j)] || {};
      var raw = x.value !== undefined ? x.value : applySelector(x.rows || [], it.field);
      var sel = N.spec.parseSelector(it.field) || { fn: 'first' };
      var defaultFormat = (sel.fn === 'count' || sel.fn === 'distinct') ? 'count' : 'bytes';
      var val = fmt(raw, it.format || defaultFormat);
      return h('div.stat' + (it.tone ? '.' + it.tone : ''), [
        h('div.stat-v', it.href ? h('a.ncdu-link', { 'data-ncdu': it.href, href: '#' }, val) : val),
        h('div.stat-l', String(it.label || '')),
        x.error ? chip(x.error, 'bad') : null,
      ]);
    });
    return h('div.stats', items);
  }

  function tableRows(b, x) {
    var rows = x.rows || [];
    var sort = b.sort || null;
    if (sort && sort.field) rows = rows.slice().sort(function (p, q) {
      var a = p[sort.field], c = q[sort.field];
      return (a < c ? -1 : a > c ? 1 : 0) * (sort.dir === 'asc' ? 1 : -1);
    });
    return rows.slice(0, b.limit || 50);
  }
  function tableBlock(b, x) {
    if (!x) return h('p.empty', 'no data');
    if (x.error) return errorCard(b, x);
    var rows = tableRows(b, x);
    var cols = b.columns?.length ? b.columns : Object.keys(rows[0] || {});
    var head = h('tr', cols.map(function (c) { return h('th' + (isNum(rows[0] && rows[0][c]) ? '.num' : ''), String(c)); }).concat(b.actions ? [h('th', '')] : []));
    var body = rows.map(function (r) {
      return h('tr', cols.map(function (c) { return h('td' + (isNum(r[c]) ? '.num' : ''), cell(r, c, b.recorded)); })
        .concat(b.actions ? [h('td.act', (b.actions || []).map(function (a) {
          return h('button.link', { onclick: function () { act(a, r); } }, a.label);
        }))] : []));
    });
    return h('div.tablewrap', [
      rows.length ? null : h('p.empty', 'No matching rows'),
      h('table.rows', [h('thead', head), h('tbody', body)]),
      x.rows && (x.total ?? x.rows.length) > rows.length ? h('p.more', 'showing ' + rows.length + ' of ' + count(x.total != null ? x.total : x.rows.length)) : null,
      b.recorded ? null : h('div.blockfoot', staleTag(x)),
    ]);
  }
  function isNum(v) { return typeof v === 'number'; }
  function cell(r, c, recorded) {
    var v = r[c];
    if (v == null) return '—';
    if (!recorded && N.bridge.state.disk && (c === 'path' || c === 'newestFilePath') && typeof v === 'string') {
      var directory = c === 'path' && r.nfiles != null;
      return h('button.link.disk-path', {
        title: directory ? 'Browse directory' : 'Inspect file',
        onclick: function () { N.ui.open(directory ? 'nav' : 'inspector', v); }
      }, v);
    }
    if (c === 'size' || c === 'alloc' || c === 'bytes') return bytes(v);
    if (c === 'mtime' || c === 'oldestFileMtime' || c === 'newestFileMtime' || c === 'at') return N.fmt.date(v);
    if (c === 'verdict') return chip(String(v), v === 'broken' ? 'bad' : v === 'suspicious' ? 'warn' : v === 'ok' ? 'good' : 'muted');
    if (typeof v === 'number') return N.fmt.count(v);
    return String(v);
  }
  function act(a, row) {
    if (a.open) {
      var view = a.open[0], arg = N.md.template(a.open[1], row);
      N.ui.open(view, arg);
    } else if (a.ask) N.ui.ask(N.md.template(a.ask, row));
  }

  function listBlock(b, x) {
    var rows = ((x && x.rows) || []).slice(0, b.limit || 20);
    return h('ul.list', rows.map(function (r) {
      return h('li', [
        h('span.l-main', String(r[b.label] == null ? r.path : r[b.label])),
        b.secondary ? h('span.l-sub', String(r[b.secondary] == null ? '' : (r[b.secondary] > 1e9 ? bytes(r[b.secondary]) : r[b.secondary]))) : null,
        h('span.l-val', r[b.value] == null ? '' : bytes(r[b.value])),
      ]);
    }));
  }

  function barBlock(b, x) {
    var rows = ((x && x.rows) || []).slice(0, b.limit || 8);
    var max = rows.reduce(function (m, r) { return Math.max(m, Number(r[b.map.value]) || 0); }, 0) || 1;
    return h('div.bars', rows.map(function (r) {
      var v = Number(r[b.map.value]) || 0;
      return h('div.bar', [
        h('span.b-lab', String(r[b.map.label] == null ? '(none)' : r[b.map.label])),
        h('span.b-track', h('span.b-fill', { style: { width: (100 * v / max).toFixed(1) + '%' } })),
        h('span.b-val', b.format === 'bytes' ? bytes(v) : count(v)),
      ]);
    }));
  }

  function sparkBlock(b, x) {
    var rows = (x && x.rows) || [];
    if (rows.length < 2) return h('p.empty', 'not enough points');
    var xs = rows.map(function (r) { return Number(r[b.map.x]); });
    var ys = rows.map(function (r) { return Number(r[b.map.y]); });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = 0, y1 = Math.max.apply(null, ys) || 1;
    var W = 300, H = 80;
    var d = rows.map(function (r, i) {
      var px = ((Number(r[b.map.x]) - x0) / ((x1 - x0) || 1)) * W;
      var py = H - (Number(r[b.map.y]) / y1) * H;
      return (i ? 'L' : 'M') + px.toFixed(1) + ',' + py.toFixed(1);
    }).join(' ');
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'spark');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5');
    svg.appendChild(path);
    return h('div.sparkwrap', [svg, h('div.sparkfoot', bytes(y1))]);
  }

  function verdictsBlock(b, x) {
    var rows = (x && x.rows) || [];
    var g = Object.create(null);
    rows.forEach(function (r) {
      var k = r[b.group || 'verdict'] || 'unknown';
      g[k] = g[k] || { n: 0, bytes: 0 };
      g[k].n++; g[k].bytes += r.size || r.bytes || 0;
    });
    return h('div.verdicts', Object.keys(g).map(function (k) {
      return h('div.v', [chip(k, k === 'broken' ? 'bad' : k === 'suspicious' ? 'warn' : k === 'ok' ? 'good' : 'muted'),
        h('b', count(g[k].n)), h('span.muted', bytes(g[k].bytes))]);
    }));
  }

  function keyvalsBlock(b, x) {
    var row = ((x && x.rows) || [])[0] || {};
    var keys = b.keys || Object.keys(row);
    return h('dl.kv', keys.map(function (k) {
      return [h('dt', String(k)), h('dd', row[k] == null ? '—' : (typeof row[k] === 'number' && b.format === 'bytes' ? bytes(row[k]) : String(row[k])))];
    }));
  }

  function queryBlock(b, x) {
    var rows = (x && x.rows) || [];
    var ex = x && x.explain;
    return h('div.queryblock', [
      ex ? h('p.qline', 'rows ' + count(ex.rows) + ' · matched ' + count(ex.matched) + ' · scanned ' + count(ex.scanned) + ' · bytes ' + bytes(ex.bytes) + ' · cache ' + ex.cache + (ex.filteredInJs ? ' · JS filter' : '')) : null,
      b.show && b.show.indexOf('sql') >= 0 && ex && ex.sql ? h('pre.src', ex.sql) : null,
      h('details', [h('summary', 'the plan'), h('ol.plan', ((ex && ex.plan) || []).map(function (p) { return h('li', p); }))]),
      rows.length ? h('p.muted', rows.length + ' rows available') : null,
    ]);
  }

  function actionsBlock(b) {
    return h('div.actions', (b.buttons || []).map(function (bt) {
      if (N.bridge.state.disk && bt.plan) return null;
      return h('button.btn' + (bt.plan ? '.primary' : ''), {
        onclick: function () {
          if (bt.ask) return N.ui.ask(bt.ask);
          if (bt.open) return N.ui.open(bt.open[0], bt.open[1]);
          if (bt.plan) {
            N.bridge.call('plan.create', { op: bt.plan.op, ir: bt.plan.of && bt.plan.of.q ? bt.plan.of.q : null })
              .then(function (p) {
                var ok = root.confirm('Apply ' + p.op + ' to ' + p.paths + ' paths (' + bytes(p.bytes) + ')?\n\n' + p.preview.slice(0, 10).join('\n'));
                if (!ok) return;
                return N.bridge.call('plan.apply', { token: p.token }).then(function (r) {
                  N.bridge.toast('applied: ' + r.paths + ' paths, ' + bytes(r.freed) + ' freed');
                });
              })
              .catch(function (e) { N.bridge.toast(e.message, true); });
          }
        },
      }, bt.label);
    }));
  }

  function errorCard(b, x) {
    return h('div.blockerr', [h('b', b.kind + ' could not render'), h('p', x.error + (x.message ? ': ' + x.message : '')), h('p.muted', 'fix the bind or the spec; the rest of the tile still renders')]);
  }

  var RENDER = {
    stats: statBlock,
    stat: function (b, x) { return h('div.stat.big', [h('div.stat-v', fmt(x && (x.value !== undefined ? x.value : applySelector(x.rows || [], b.field)), b.format || 'bytes')), h('div.stat-l', String(b.label || ''))]); },
    table: tableBlock,
    list: listBlock,
    bar: barBlock,
    histogram: barBlock,
    spark: sparkBlock,
    timeline: sparkBlock,
    verdicts: verdictsBlock,
    keyvals: keyvalsBlock,
    query: queryBlock,
    actions: function (b) { return actionsBlock(b); },
    divider: function () { return h('hr.div'); },
    tree: listBlock,
    treemap: function (b, x) {
      var rows = (x && x.rows) || [];
      var depth = b.maxDepth || 2;
      var kids = rows.filter(function (r) { return r.depth <= depth && r.size > 0; }).slice(0, b.maxCells || 2000);
      return kids.length ? N.treemap.render(kids.map(function (r) { return { label: r.name || r.path, value: r.size, path: r.path }; }), { onPick: function (p) { N.ui.open('nav', p); } }) : h('p.empty', 'no directories');
    },
    markdown: function (b) { return h('div.md', { html: N.md.render(b.text).html }); },
  };

  // ---- the tile
  function render(spec, opts) {
    opts = opts || {};
    var v = N.spec.validate(spec, {});
    var tile = h('div.tile' + (opts.inline ? '.inline' : ''), [
      h('div.tile-hd', [h('b', String(spec.title || '(untitled)')), spec.subtitle ? h('span.muted', String(spec.subtitle)) : null]),
      v.issues.filter(function (i) { return i.severity === 'error'; }).length
        ? h('div.tile-issues', v.issues.filter(function (i) { return i.severity === 'error'; }).map(function (i) { return h('div.issue', [h('code', i.path || 'spec'), ' ', i.message, i.fix ? h('span.fix', ' → ' + i.fix) : null]); }))
        : null,
      h('div.tile-body', 'loading…'),
    ]);
    var body = tile.querySelector('.tile-body');

    if (!v.spec || !v.spec.blocks.length) {
      N.clear(body).appendChild(h('p.empty', 'this tile has no valid blocks'));
      return tile;
    }

    function paint(d) {
      N.clear(body);
      v.spec.blocks.forEach(function (b, i) {
        b.__i = i;
        var key = bindId('b' + i, 0);
        // stats binds once per item, so it needs the whole map; every other kind gets its own
        var x = b.kind === 'stats' ? d.byBind : d.byBind[key];
        var fn = RENDER[b.kind];
        var node;
        try { node = fn ? fn(b, x) : h('div.blockerr', 'unknown block kind ' + b.kind); }
        catch (e) { node = h('div.blockerr', 'this block failed: ' + e.message); }
        body.appendChild(h('div.block', { style: { gridColumn: 'span ' + (b.span || 12) } }, [
          b.title ? h('div.block-hd', String(b.title)) : null,
          node,
          b.note ? h('p.note', String(b.note)) : null,
        ]));
      });
    }
    if (opts.data) paint(opts.data);
    else fetchData(spec).then(paint).catch(function (e) {
      N.clear(body).appendChild(h('p.empty', 'could not load this tile: ' + e.message));
    });

    return tile;
  }

  N.tile = { tableRows: tableRows, render: render, applySelector: applySelector, fetchData: fetchData, bindsOf: bindsOf, RENDER: RENDER };
})(window);
