// views.js — the app's own instruments. Each view is {title, about, render(el)} and gets
// data only through the components runtime, never by inventing a query.
(function (root) {
  var N = (root.NCDU = root.NCDU || {});
  var h = N.h, bytes = N.fmt.bytes, count = N.fmt.count, fmt = N.fmt.fmt;

  function rt() { return N.bridge.rt(); }

  function panel(children) { return h('div.view', children); }
  function head(title, sub) { return h('div.view-hd', [h('h2', title), sub ? h('p.muted', sub) : null]); }
  function errBox(e) { return h('div.blockerr', [h('b', 'could not load'), h('p', e && e.message ? e.message : String(e))]); }
  function empty(msg, action) { return h('div.empty', [h('p', msg), action || null]); }

  // ------------------------------------------------------------------ nav
  var nav = {
    title: 'Navigator', about: 'where the bytes are, as a treemap and a table',
    render: function (el, host) {
      var path = host.path || '/home/manuel';
      N.clear(el).appendChild(panel([
        head('Navigator', path),
        h('div.crumbs', crumbs(path)),
        h('div.nav-box', 'loading…'),
        h('div.nav-table'),
      ]));
      var box = el.querySelector('.nav-box');
      var table = el.querySelector('.nav-table');

      var ir = N.ir.ir;
      var listing = N.bridge.state.disk
        ? N.bridge.env().exec(ir.limit(ir.orderBy(ir.where(ir.dirs(path), 'parent', 'eq', path), 'size', 'desc'), 24))
        : rt().dirs(path).top(24).run();
      listing.then(function (r) {
        var rows = r.rows || [];
        N.clear(box).appendChild(N.treemap.render(rows.map(function (d) { return { label: d.name || d.path, value: d.size, path: d.path }; }), {
          onPick: function (p) { host.go(p); },
          width: 660, height: 300,
        }));
        N.clear(table).appendChild(h('div.tablewrap', h('table.rows', [
          h('thead', h('tr', [h('th', 'directory'), h('th.num', 'bytes'), h('th.num', 'alloc'), h('th.num', 'files'), h('th.num', 'errors')])),
          h('tbody', rows.map(function (d) {
            return h('tr', { onclick: function () { host.go(d.path); }, class: 'pick' }, [
              h('td', d.path.replace(path === '/' ? '' : path, '.') || d.path),
              h('td.num', bytes(d.size)),
              h('td.num', bytes(d.alloc)),
              h('td.num', count(d.nfiles)),
              h('td.num', d.scanned === 2 ? h('span.chip.warn', 'partial') : ''),
            ]);
          })),
        ])));
        var ex = r.explain || {};
        table.appendChild(h('p.muted', 'Showing ' + rows.length + ' of ' + (ex.matched != null ? ex.matched : '?') + ' rows · ' + (r.cached ? 'cached' : r.ms + ' ms') + ' · scanned ' + (ex.scanned != null ? ex.scanned : '?')));
      }).catch(function (e) { N.clear(box).appendChild(errBox(e)); });

      function crumbs(p) {
        var parts = p.split('/').filter(Boolean);
        var out = [h('a.ncdu-link', { href: '#', onclick: function (e) { e.preventDefault(); host.go(N.bridge.state.status.root || '/home/manuel'); } }, '~')];
        var acc = '';
        parts.forEach(function (part, i) {
          acc += '/' + part;
          var target = acc;
          out.push(h('span.sep', '/'));
          out.push(h('a', { href: '#', onclick: function (e) { e.preventDefault(); host.go(target); } }, part));
        });
        return out;
      }
    },
  };

  // ------------------------------------------------------------------ files
  var files = {
    title: 'Files', about: 'the biggest files, with a size slider',
    render: function (el, host) {
      var q = rt().files()
        .param('minMB', { type: 'range', min: 0, max: 20000, step: 50, default: N.bridge.state.disk ? 0 : 500, unit: 'MB', doc: 'minimum apparent size' })
        .param('ext', { type: 'select', options: ['any', 'js', 'ts', 'go', 'json', 'py', 'mp4', 'mkv', 'zip', 'gz', 'iso', 'img', 'sqlite'], default: 'any' })
        .doc({ summary: 'Files above a size threshold', tags: ['core'], examples: ['await files().bigger("1GB").top(5).run()'] });

      var doc = q.doc();
      var schema = q.params().schema;

      var slider = h('input.slider', { type: 'range', min: schema.minMB.min, max: schema.minMB.max, step: schema.minMB.step, value: schema.minMB.default });
      var out = h('b', schema.minMB.default + ' MB');
      var sel = h('select', schema.ext.options.map(function (o) { return h('option', { value: o }, o); }));

      N.clear(el).appendChild(panel([
        head('Files', doc.summary),
        h('div.toolbar', [
          h('label.lbl', 'min size'), slider, out,
          h('label.lbl', 'ext'), sel,
          h('button.btn', { onclick: function () { host.ask('Why are these the biggest files? ' + doc.summary); } }, 'ask the agent'),
        ]),
        h('div.files-table', 'loading…'),
        h('details.dochint', [h('summary', 'the query behind this view'), h('pre.src', doc.summary), h('p.muted', doc.toPrompt())]),
      ]));
      var box = el.querySelector('.files-table');

      function run() {
        var ir = N.ir.ir;
        var bound = host.path === N.bridge.state.status.root ? rt().files() : rt().tree(host.path);
        if (sel.value !== 'any') bound = bound.ext(sel.value);
        var query = bound.toIR();
        if (+slider.value) query = ir.where(query, 'size', 'gte', +slider.value * 1e6);
        out.textContent = slider.value + ' MB';
        N.clear(box).appendChild(h('p.muted', 'running…'));
        N.bridge.env().exec(ir.limit(ir.orderBy(query, 'size', 'desc'), 100)).then(function (r) {
          N.clear(box);
          var ex = r.explain || {};
          box.appendChild(h('div.explain', 'scanned ' + count(ex.scanned) + ' · matched ' + count(ex.matched) +
            ' · rows ' + (ex.exact ? count(ex.rows) : '≤ ' + count(ex.rowsUpper)) +
            ' · bytes read ' + bytes(ex.bytes) + ' · cache ' + ex.cache + (ex.filteredInJs ? ' · JS filter' : '')));
          box.appendChild(h('div.tablewrap', h('table.rows', [
            h('thead', h('tr', [h('th', 'path'), h('th.num', 'size'), h('th.num', 'alloc'), h('th.num', 'modified')])),
            h('tbody', r.rows.map(function (f) {
              return h('tr', { class: 'pick', onclick: function () { host.select(f.path); } }, [
                h('td', f.path), h('td.num', bytes(f.size)), h('td.num', bytes(f.alloc)), h('td.num', N.fmt.date(f.mtime)),
              ]);
            })),
          ])));
        }).catch(function (e) { N.clear(box).appendChild(errBox(e)); });
      }
      slider.addEventListener('input', function () { out.textContent = slider.value + ' MB'; });
      slider.addEventListener('change', run);
      sel.addEventListener('change', run);
      run();
    },
  };

  // ------------------------------------------------------------------ inspector
  var inspector = {
    title: 'Inspector', about: 'one path: facts, verdict, and the checks that produced it',
    render: function (el, host) {
      var p = host.selection;
      if (!p) {
        N.clear(el).appendChild(panel([head('Inspector', 'select a path in Navigator or Files'), empty('Nothing selected.')]));
        return;
      }
      N.clear(el).appendChild(panel([
        head('Inspector', p),
        h('div.insp-body', 'loading…'),
      ]));
      var box = el.querySelector('.insp-body');
      if (N.bridge.state.disk) {
        N.bridge.call('file.stat', { path: p }).then(function (row) {
          if (!row) return N.clear(box).appendChild(empty('No metadata in this generation.'));
          var list = h('dl.kv');
          Object.keys(row).forEach(function (key) {
            list.appendChild(h('dt', key));
            list.appendChild(h('dd', String(row[key] == null ? '—' : row[key])));
          });
          N.clear(box).appendChild(list);
        }).catch(function (e) { N.clear(box).appendChild(errBox(e)); });
        return;
      }
      N.bridge.call('file.read', { path: p, range: [0, 32] }).then(function (r) {
        var hex = (r.bytes || []).slice(0, 16).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join(' ');
        N.clear(box).appendChild(h('div', [
          h('dl.kv', [h('dt', 'path'), h('dd', p), h('dt', 'size'), h('dd', bytes(r.size)), h('dt', 'first bytes'), h('dd', h('code', hex || '—'))]),
          h('div.toolbar', [
            h('button.btn.primary', { onclick: function () { verify(p, box, ['magic', 'truncated', 'empty']); } }, 'verify'),
            h('a.ncdu-link', { href: '#', onclick: function (e) { e.preventDefault(); N.md.dispatch('ncdu:under?p=' + encodeURIComponent(p), N.ui.handlers(), N.bridge.toast); } }, 'filter files to this directory'),
          ]),
          h('div.verdict'),
        ]));
      }).catch(function (e) { N.clear(box).appendChild(errBox(e)); });
    },
  };

  function verify(p, box, checks) {
    var slot = box.querySelector('.verdict');
    slot.textContent = 'reading bytes…';
    N.bridge.call('file.verify', { paths: [p], checks: checks }).then(function (r) {
      var v = r.verdicts[0];
      N.clear(slot).appendChild(h('div', [
        h('p', [h('b', 'verdict: '), h('span.chip.' + (v.verdict === 'broken' ? 'bad' : v.verdict === 'ok' ? 'good' : 'warn'), v.verdict), h('span.muted', '  ' + bytes(r.bytesRead) + ' read')]),
        h('ul.checks', v.checks.map(function (c) {
          return h('li', [h('span.chip.' + (c.ok ? 'good' : 'bad'), c.id), ' ', c.reason || '', c.bytesRead ? h('span.muted', '  (' + c.bytesRead + ' B)') : null]);
        })),
      ]));
    }).catch(function (e) { N.clear(slot).appendChild(errBox(e)); });
  }

  // ------------------------------------------------------------------ checks
  var checks = {
    title: 'Checks', about: 'validity across the index: the declared anomalies, verified',
    render: function (el, host) {
      if (N.bridge.state.disk) {
        N.clear(el).appendChild(panel([head('Checks', 'Paths missing from the current scan'), h('div.checks-body', 'loading…')]));
        var body = el.querySelector('.checks-body');
        N.bridge.call('scan.errors').then(function (r) {
          N.clear(body).appendChild(h('p', r.rows.length + ' of ' + r.total + ' errors'));
          r.rows.forEach(function (row) { body.appendChild(h('p', row.path + ' · ' + row.err)); });
        }).catch(function (e) { N.clear(body).appendChild(errBox(e)); });
        return;
      }
      N.clear(el).appendChild(panel([
        head('Checks', 'verify the fixtures the generator marked anomalous'),
        h('div.toolbar', [h('button.btn.primary', { onclick: function () { run(el); } }, 'verify anomalies')]),
        h('div.checks-body', 'press "verify anomalies"'),
      ]));
      function run() {
        var box = el.querySelector('.checks-body');
        N.clear(box).appendChild(h('p.muted', 'reading headers and tails…'));
        // the anomalies are part of the fixture; the index records them as ordinary files,
        // so we find them the way a person would: by the query, then verify.
        rt().files().where(rt().pure(function (f) { return /(clip-000\.mp4|archive-000\.zip|dump-000\.gz|photo-000\.jpg|paper-000\.pdf|image-000\.iso|mod-000\.js)$/.test(f.path); }))
          .limit(50).run().then(function (r) {
            var paths = r.rows.map(function (x) { return x.path; });
            return N.bridge.call('file.verify', { paths: paths, checks: ['magic', 'truncated', 'empty'] });
          }).then(function (r) {
            N.clear(box);
            var bad = r.verdicts.filter(function (v) { return v.verdict !== 'ok'; });
            box.appendChild(h('p', [h('b', bad.length + ' of ' + r.verdicts.length), ' flagged · ' + bytes(r.bytesRead) + ' read']));
            box.appendChild(h('div.tablewrap', h('table.rows', [
              h('thead', h('tr', [h('th', 'path'), h('th', 'verdict'), h('th', 'why')])),
              h('tbody', r.verdicts.map(function (v) {
                var why = v.checks.filter(function (c) { return !c.ok; }).map(function (c) { return c.id + ': ' + (c.reason || 'failed'); }).join('; ');
                return h('tr', { class: 'pick', onclick: function () { host.select(v.path); } }, [
                  h('td', v.path),
                  h('td', h('span.chip.' + (v.verdict === 'broken' ? 'bad' : v.verdict === 'ok' ? 'good' : 'warn'), v.verdict)),
                  h('td', why || '—'),
                ]);
              })),
            ])));
          }).catch(function (e) { N.clear(box).appendChild(errBox(e)); });
      }
    },
  };

  // ------------------------------------------------------------------ queries
  var queries = {
    title: 'Queries', about: 'the saved views tiles bind to',
    render: function (el, host) {
      N.clear(el).appendChild(panel([head('Queries', 'saved views'), h('div.q-body', 'loading…')]));
      var box = el.querySelector('.q-body');
      N.bridge.loadViews().then(function (rows) {
        N.clear(box);
        if (!rows.length) return box.appendChild(empty('No saved views yet. The agent can save one from an eval.'));
        box.appendChild(h('ul.list', rows.map(function (v) {
          return h('li', [h('span.l-main', v.title), h('span.l-val.muted', v.id),
            h('button.link', { onclick: function () { N.bridge.call('q.explain', { ir: JSON.parse(v.ir || '{}') }).then(function (ex) { N.bridge.toast(v.id + ': rows ' + ex.rows + ', scanned ' + ex.scanned); }); } }, 'explain')]);
        })));
      }).catch(function (e) { N.clear(box).appendChild(errBox(e)); });
    },
  };

  // ------------------------------------------------------------------ docs
  var docs = {
    title: 'Docs', about: 'the API and the tile spec, generated from the code',
    render: function (el, host) {
      if (N.bridge.state.disk) {
        var text = h('pre.src', N.docs.help());
        var topics = N.docs.topics.concat(['examples']).map(function (topic) {
          return h('button.link', { onclick: function () {
            text.textContent = N.docs.help(topic);
          } }, topic);
        });
        N.clear(el).appendChild(panel([
          head('Docs', 'Private index · /eval return help("filters")'),
          h('div.toolbar', topics), text,
          h('h3', 'Copy a complete example into /eval'),
          h('pre.src', N.docs.help.examples('cleanup')),
          h('h3', 'Tile specification'), h('pre.src', N.spec.doc(true).toPrompt())
        ]));
        return;
      }
      var apiDoc = rt().files().doc();
      N.clear(el).appendChild(panel([
        head('Docs', 'generated from the registry'),
        h('h3', 'the query API'),
        h('pre.src', apiDoc.toPrompt()),
        h('div.md', { html: N.md.render(apiDoc.toMarkdown()).html }),
        h('h3', 'the tile spec'),
        h('pre.src', N.spec.doc().toPrompt()),
        h('h3', 'fragments'),
        h('p.muted', 'defined: ' + (rt().fragments.defined().join(', ') || '(none)')),
      ]));
    },
  };

  N.views = { nav: nav, files: files, inspector: inspector, checks: checks, queries: queries, docs: docs };
})(window);
