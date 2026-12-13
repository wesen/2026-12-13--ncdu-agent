// bridge.js — everything between the page and slop.
//   * claude.use(...) once, then a small `call()` for actor actions
//   * the components runtime, with env.exec/explain/plan wired to those actions
//   * tile documents, the per-viewer layout document, and saved views
// The page never writes tiles/*; it calls tile.* actions.
(function (root) {
  var N = (root.NCDU = root.NCDU || {});
  var state = {
    ready: false,
    visitor: { id: 'anon' },
    gen: 0,
    status: null,
    tiles: {},
    tileList: [],
    views: [],
    layout: null,
    parked: [],
    errors: [],
  };

  var slop = null, db = null, user = null, agentCap = null;

  function call(action, args) {
    if (!slop) return Promise.reject(new Error('not connected to slop'));
    return slop.call(action, args || {});
  }

  function toast(msg, bad) {
    var el = document.getElementById('toast');
    if (!el) { console.log((bad ? 'error: ' : '') + msg); return; }
    el.textContent = msg;
    el.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.className = ''; }, bad ? 6000 : 3000);
  }

  // ------------------------------------------------------------ the API runtime
  var runtime = null;
  function env() {
    return {
      disk: state.disk,
      now: function () { return Math.floor(Date.now() / 1000); },
      gen: function () { return state.gen; },
      exec: function (ir) {
        var started = performance.now();
        return call('q.run', { ir: ir }).then(function (r) {
          if (state.disk) r.ms = Math.round(performance.now() - started);
          state.gen = r.explain && r.explain.gen ? r.explain.gen : state.gen;
          return r;
        });
      },
      explain: function (ir) { return call('q.explain', { ir: ir }); },
      plan: function (op, ir, opts) { return call('plan.create', { op: op, ir: ir, expect: opts && opts.expect }); },
      planApply: function (token) { return call('plan.apply', { token: token }); },
    };
  }
  function rt() {
    if (!runtime) runtime = N.components.makeRuntime(env());
    return runtime;
  }

  // ------------------------------------------------------------ tiles
  function tileView(doc) { return 'tile:' + doc.id; }

  function loadTiles() {
    if (!db) return Promise.resolve([]);
    return db.collection('tiles').get().then(function (snap) {
      state.tiles = {};
      snap.docs.forEach(function (d) {
        var t = d.data();
        if (!t) return;
        t.id = d.id;
        state.tiles[d.id] = t;
      });
      state.tileList = Object.keys(state.tiles).map(function (k) { return { id: k, title: state.tiles[k].title, icon: state.tiles[k].icon, at: state.tiles[k].at }; })
        .sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      return state.tileList;
    });
  }

  function watchTiles(onChange) {
    if (!db) return;
    try {
      db.collection('tiles').onSnapshot(function (snap) {
        state.tiles = {};
        snap.docs.forEach(function (d) { var t = d.data(); if (t) { t.id = d.id; state.tiles[d.id] = t; } });
        loadTiles().then(function () { if (onChange) onChange(); });
      });
    } catch (e) { /* older runtime: no live snapshots */ }
  }

  function knownViews() {
    var base = ['nav', 'files', 'inspector', 'checks', 'queries', 'docs', 'agent'];
    if (N.reports && state.disk) base.push('reports');
    return base.concat(Object.keys(state.tiles).map(function (id) { return 'tile:' + id; }));
  }

  // ------------------------------------------------------------ layout (a document per viewer)
  var saveTimer = null;
  // A slop document path is <collection>/<doc> (even segments), and a db rule's {self}
  // must be its LAST segment — so "ui/layout/<id>" is rejected and "layout/<id>" is right.
  function layoutPath() { return 'layout/' + state.visitor.id; }

  function loadLayout() {
    var local = null;
    try { var raw = window.localStorage.getItem('ncdu.layout'); if (raw) local = JSON.parse(raw); } catch (e) {}
    if (!db) return Promise.resolve(local);
    return db.doc(layoutPath()).get().then(function (d) {
      if (!d.exists) return local;
      var v = d.data();
      return v && v.root ? v : local;
    }).catch(function () { return local; });
  }
  var layoutLocal = false;
  function saveLayout(tree, parked) {
    if (!db) return;
    clearTimeout(saveTimer);
    var body = { v: 1, root: tree, parked: parked || [], at: Math.floor(Date.now() / 1000) };
    function locally() { try { window.localStorage.setItem('ncdu.layout', JSON.stringify(body)); } catch (e) {} }
    saveTimer = setTimeout(function () {
      if (layoutLocal) return locally();
      db.doc(layoutPath()).set(body).catch(function (e) {
        // A guest cannot write the per-person document ({self} is for signed-in people),
        // so keep the layout in this browser and say so once.
        layoutLocal = true;
        locally();
        if (!saveLayout.warned) {
          saveLayout.warned = true;
          toast('layout kept in this browser only (' + (e.code || e.message) + ')');
        }
      });
    }, 400);
  }

  // ------------------------------------------------------------ saved views
  function loadViews() {
    return call('q.list', {}).then(function (rows) { state.views = rows || []; return state.views; })
      .catch(function () { return []; });
  }

  // ------------------------------------------------------------ boot
  function boot() {
    var claude = root.claude;
    if (!claude || !claude.use) return Promise.reject(new Error('window.claude is missing: open the app through its mount, not the sandbox URL'));
    return Promise.all([claude.use('slop'), claude.use('db'), claude.use('user'), claude.use('agent').catch(function () { return null; })]).then(function (mods) {
      slop = mods[0]; db = mods[1]; user = mods[2]; agentCap = mods[3] || null;
      state.agentAvailable = !!agentCap;
      return Promise.resolve(user && user.me ? user.me() : null).then(function (me) {
        state.visitor = { id: (me && me.id) || 'anon', name: (me && me.name) || '', guest: !!(me && me.guest), level: (me && me.level) || '' };
        return call('scan.status', {});
      });
    }).then(function (st) {
      state.status = st;
      state.disk = st.provider === 'upload';
      state.gen = state.disk ? st.current : st.current || st.gen || 0;
      state.ready = true;
      return loadTiles();
    }).then(function () { return loadViews(); }).then(function () { return state; });
  }

  function rescan(seed) {
    return call('scan.start', { provider: 'fake', seed: seed || 42 }).then(function (r) {
      toast('rescanning into generation ' + r.gen + '…');
      return r;
    });
  }

  N.bridge = {
    state: state, boot: boot, call: call, toast: toast, rt: rt, env: env,
    loadTiles: loadTiles, watchTiles: watchTiles, knownViews: knownViews,
    loadLayout: loadLayout, saveLayout: saveLayout, loadViews: loadViews,
    rescan: rescan, tileView: tileView,
    threadPreferences: function () {
      return db && !state.visitor.guest ? db.doc('threads/' + state.visitor.id) : null;
    },
    get agent() { return agentCap; },
    get visitor() { return state.visitor; },
  };
})(window);
