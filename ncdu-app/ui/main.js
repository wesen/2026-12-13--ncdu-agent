// main.js — boot, the view registry, the ncdu: dispatch table, and the header.
(function (root) {
  var N = (root.NCDU = root.NCDU || {});
  var h = N.h;

  var state = { path: '/home/manuel', selection: null, layout: null, parked: [] };
  var currentEl = null, currentView = null;

  function known() { return N.bridge.knownViews(); }
  if (N.reports) N.views.reports = {title:'Reports',render:N.reports.render};
  // Discover old reports without replacing the user's active view.
  function offerReports() {
    if (N.dock.tileOf(state.layout, 'reports')) return;
    const layout = N.dock.addView(state.layout,'reports',known(),NEAR.reports);
    const tile = N.dock.tileOf(layout,'reports');
    if (tile) tile.active = N.dock.tilesOf(state.layout).find(t=>t.id===tile.id)?.active || tile.active;
    change(layout, {report:true});
  }

  function titleOf(view) {
    if (view.indexOf('tile:') === 0) {
      var t = N.bridge.state.tiles[view.slice(5)];
      return t ? (t.icon === 'film' ? '▣ ' : '▤ ') + t.title : 'tile ' + view.slice(5);
    }
    var v = N.views[view];
    return v ? v.title : view;
  }

  function preset() {
    return N.dock.split('row', [
      N.dock.tile(['nav', 'queries', 'docs']),
      N.dock.split('col', [N.dock.tile(['files', 'inspector', 'checks']), N.dock.tile(['agent'])], [0.62, 0.38]),
    ], [0.34, 0.66]);
  }
  var NEAR = { reports: ['files', 'nav'], nav: ['files'], files: ['nav', 'inspector'], inspector: ['files'], checks: ['files'], agent: ['files'], queries: ['nav'], docs: ['nav'] };

  // where a view renders: static views from views.js, tile:<id> from tile.js
  function renderView(view, el) {
    var s = N.bridge.state;
    if (s.disk && !s.gen && (view === 'nav' || view === 'files' || view === 'checks' ||
        view === 'inspector' || view.indexOf('tile:') === 0)) {
      var st = s.status;
      var message = st.state === 'running'
        ? 'Receiving a snapshot. This view will load after publication.'
        : 'Publish a snapshot with disk-scan to load this view.';
      N.clear(el).appendChild(h('div.empty.index-wait', message));
      return;
    }
    if (currentEl && currentEl !== el) { /* keep it simple: one body at a time */ }
    currentEl = el; currentView = view;
    if (view.indexOf('tile:') === 0) {
      var id = view.slice(5);
      var t = N.bridge.state.tiles[id];
      if (!t) { N.clear(el).appendChild(h('div.missing-view', ['no tile document ', id])); return; }
      N.clear(el).appendChild(N.tile.render(t));
      return;
    }
    if (view === 'agent') { N.agent.render(el); return; }
    var v = N.views[view];
    if (!v) { N.clear(el).appendChild(h('div.missing-view', 'unknown view ' + view)); return; }
    v.render(el, host);
  }

  function change(newRoot, opts) {
    var n = N.dock.normalize(newRoot, known(), { park: true });
    state.layout = n.root;
    state.parked = state.parked.concat(n.parked).filter(function (v, i, a) { return a.indexOf(v) === i; });
    draw(opts?.report);
    if (!opts || !opts.transient) N.bridge.saveLayout(state.layout, state.parked);
  }

  function draw(report) {
    const dock = document.getElementById('dock');
    // Opening a static report must not rerun queries in the other panes.
    const reuse = new Map();
    if (report) for (const body of dock.querySelectorAll('.tilebody[data-view]')) {
      if (body.dataset.view !== 'reports') reuse.set(body.dataset.view,body);
    }
    N.layout.render(dock, {
      reuse,
      root: state.layout, known: known(), titleOf: titleOf,
      renderView: renderView,
      change: change,
    });
  }

  function open(view, arg) {
    if (view === 'nav' && arg) state.path = arg;
    if (view === 'inspector' && arg) state.selection = arg;
    if (view === 'files' && arg) state.selection = arg;
    var root = state.layout;
    change(N.dock.addView(root, view, known(), NEAR[view] || []), {report:view === 'reports'});

  }

  // views read host.path / host.selection: those must be live, not copies taken at boot
  var host = {
    get path() { return state.path; },
    get selection() { return state.selection; },
    go: function (p) { state.path = p; open('nav', p); },
    select: function (p) { state.selection = p; open('inspector', p); },
    ask: function (text) { ask(text); },
  };

  function ask(text) {
    // A tile or model link can suggest chat text, never a manual command.
    if (N.bridge.state.disk && /^\s*\/eval\s/.test(text)) return N.bridge.toast('Type manual commands yourself', true);
    open('agent');
    setTimeout(function () {
      var ta = document.querySelector('.composer');
      if (ta) { ta.value = text; ta.focus(); }
    }, 60);
  }

  function handlers() {
    return {
      tile: function (a) { if (a.id) open('tile:' + a.id); },
      q: function (a) { if (a.saved) open('queries'); else open('files'); },
      path: function (a) { if (a.p) host.select(a.p); },
      under: function (a) { if (a.p) { host.go(a.p); open('files'); } },
      check: function () { open('checks'); },
      plan: function (a) { N.bridge.toast('plans are created from a tile action or the agent: op ' + (a.op || '?')); },
      explain: function (a) { N.bridge.toast('explain: open the tile and read its query block'); },
      ask: function (a) { ask(a.q || ''); },
      view: function (a) { if (a.v) open(a.v); },
      layout: function () { resetLayout(); },
    };
  }

  function resetLayout() {
    if (!confirm('Reset the layout to the default arrangement? Tile documents are kept.')) return;
    change(preset());
    N.bridge.toast('layout reset');
  }

  var poll;
  function displayStatus(st) {
    var s = N.bridge.state;
    s.status = st;
    s.gen = st.current || 0;
    var busy = st.state === 'running';
    var totals = st.totals;
    var label = s.gen ? 'gen ' + s.gen + ' · ' + N.fmt.count(st.files) + ' entries · ' + N.fmt.bytes(st.bytes) : 'No index';
    if (totals) label += ' · ' + N.fmt.bytes(totals.alloc) + ' allocated' + (totals.scanned === 2 ? ' · partial' : '');
    if (busy) {
      if (!s.gen) label = 'Building first index';
      label += ' · Upload · ' + N.fmt.count(st.walked) + ' rows received';
    }
    if (st.state === 'failed') label += ' · scan failed';
    document.getElementById('status').textContent = (st.source ? st.source + ' · ' : '') + label;
    var button = document.getElementById('rescan');
    if (!s.disk) return;
    button.textContent = 'Refresh';
    clearTimeout(poll);
    if (busy || !s.gen) poll = setTimeout(refresh, 2500);
  }

  function refresh() {
    return N.bridge.call('scan.status').then(function (st) {
      var previous = N.bridge.state.status;
      var changed = st.current !== previous.current || (!st.current &&
        (st.state !== previous.state || st.available !== previous.available));
      displayStatus(st);
      if (changed && state.layout) draw();
    }).catch(function (e) {
      N.bridge.toast(e.message, true);
      if (N.bridge.state.status.state === 'running') poll = setTimeout(refresh, 2500);
    });
  }

  async function boot() {
    var s = await N.bridge.boot();
    state.path = s.status.root || state.path;
    displayStatus(s.status);
    var saved = await N.bridge.loadLayout();
    var n = N.dock.normalize(saved && saved.root ? saved.root : preset(), known(), { park: true });
    state.layout = n.root;
    state.parked = (saved && saved.parked ? saved.parked : []).concat(n.parked);
    draw();
    attach();
    N.bridge.watchTiles(function () { draw(); });
  }

  function attach() {
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('[data-ncdu]');
      if (!a) return;
      e.preventDefault();
      N.md.dispatch(a.getAttribute('data-ncdu'), handlers(), N.bridge.toast);
    });
    var rescan = document.getElementById('rescan');
    if (rescan) rescan.addEventListener('click', function () {
      if (N.bridge.state.disk) return refresh();
      N.bridge.rescan(42).then(function () {
        setTimeout(function () { location.reload(); }, 2500);
      }).catch(function (e) { N.bridge.toast(e.message, true); });
    });
    var reset = document.getElementById('reset-layout');
    if (reset) reset.addEventListener('click', resetLayout);
    var menu = document.getElementById('tiles-menu');
    if (menu) menu.addEventListener('click', function () {
      var list = document.getElementById('tiles-list');
      N.clear(list);
      var tiles = Object.keys(N.bridge.state.tiles).map(function (k) { return N.bridge.state.tiles[k]; });
      if (N.reports && N.bridge.state.disk) list.appendChild(h('button.btn', {
        onclick: () => { N.clear(list); open('reports'); }
      }, 'Reports'));
      else if (!tiles.length) list.appendChild(h('p.muted', 'no tiles yet: ask the agent to make one'));
      tiles.forEach(function (t) {
        list.appendChild(h('div.menu-row', [
          h('a', { href: '#', onclick: function (e) { e.preventDefault(); open('tile:' + t.id); } }, t.title),
          h('button.link', { onclick: function () { open('tile:' + t.id); } }, 'open'),
        ]));
      });
      if (state.parked.length) {
        list.appendChild(h('p.muted', 'missing views: ' + state.parked.join(', ')));
        list.appendChild(h('button.btn', { onclick: function () { change(N.dock.restore(state.layout, state.parked, known())); } }, 'restore what exists'));
      }
    });
  }

  N.ui = { offerReports: offerReports, open: open, ask: ask, handlers: handlers, state: state, draw: draw, reloadTiles: function () { return N.bridge.loadTiles().then(draw); }, host: host };

  document.addEventListener('DOMContentLoaded', function () {
    boot().catch(function (e) {
      var r = document.getElementById('dock');
      r.innerHTML = '';
      r.appendChild(h('div.missing-view', [h('b', 'ncdu-agent could not start'), h('p', e.message || String(e)),
        h('p.muted', 'open the app through its mount so window.claude exists, then reload.')]));
    });
  });
})(window);
