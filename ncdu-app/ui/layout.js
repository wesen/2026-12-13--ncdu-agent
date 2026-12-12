// layout.js — paints the dock: tabs, splits, gutters. All the logic is in lib/dock.js;
// this file only turns a tree into DOM and turns pointer gestures into operations.
(function (root) {
  var N = (root.NCDU = root.NCDU || {});
  var h = N.h;

  function render(el, ctx) {
    // ctx: { root, known, titleOf(view), renderView(view, hostEl), change(root), gutter(id, sizes) }
    N.clear(el).appendChild(node(ctx.root, ctx));
  }

  function node(n, ctx) {
    if (!n) return h('div.empty', 'no layout');
    if (n.t === 'tile') return tileNode(n, ctx);
    if (n.t === 'split') return splitNode(n, ctx);
    return h('div.empty', 'unknown layout node');
  }

  function tileNode(t, ctx) {
    var active = t.active || t.views[0];
    var tabs = h('div.tabs');
    var body = h('div.tilebody');
    var el = h('div.dock-tile', [tabs, body]);

    (t.views || []).forEach(function (v) {
      var title = ctx.titleOf(v);
      var known = ctx.known.indexOf(v) >= 0;
      var tab = h('div.tab' + (v === active ? '.on' : '') + (known ? '' : '.missing'), {
        draggable: true,
        title: known ? title : 'missing view: ' + v,
        onclick: function () { ctx.change(N.dock.activate(ctx.root, t.id, v)); },
        ondragstart: function (e) { e.dataTransfer.setData('text/plain', v); e.dataTransfer.effectAllowed = 'move'; },
        onauxclick: function (e) { if (e.button === 1) { e.preventDefault(); ctx.change(N.dock.closeView(ctx.root, v, ctx.known)); } },
      }, [title, h('span.tab-x', { onclick: function (e) { e.stopPropagation(); ctx.change(N.dock.closeView(ctx.root, v, ctx.known)); } }, '×')]);
      tabs.appendChild(tab);
    });

    // drop a tab: middle joins, edges split
    el.addEventListener('dragover', function (e) { e.preventDefault(); el.classList.add('drop'); });
    el.addEventListener('dragleave', function () { el.classList.remove('drop'); });
    el.addEventListener('drop', function (e) {
      e.preventDefault(); el.classList.remove('drop');
      var view = e.dataTransfer.getData('text/plain');
      if (!view) return;
      var r = el.getBoundingClientRect();
      var fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
      var side = null;
      if (fx < 0.25) side = 'left'; else if (fx > 0.75) side = 'right'; else if (fy < 0.25) side = 'top'; else if (fy > 0.75) side = 'bottom';
      ctx.change(side ? N.dock.splitWith(ctx.root, view, t.id, side, ctx.known) : N.dock.moveView(ctx.root, view, t.id, null, ctx.known));
    });

    if (!active || ctx.known.indexOf(active) < 0) {
      body.appendChild(h('div.missing-view', [
        h('b', 'missing view'), h('p', String(active)),
        h('p.muted', 'its document is not here (yet). It keeps its place in the layout.'),
      ]));
    } else {
      ctx.renderView(active, body);
    }
    return el;
  }

  function splitNode(s, ctx) {
    var el = h('div.dock-split.' + s.dir);
    s.kids.forEach(function (k, i) {
      if (i > 0) el.appendChild(gutter(s, i, ctx));
      var cell = h('div.dock-cell', { style: { flexGrow: String((s.sizes[i] || 1 / s.kids.length) * 1000) } }, node(k, ctx));
      el.appendChild(cell);
    });
    return el;
  }

  function gutter(s, i, ctx) {
    var g = h('div.gutter.' + s.dir);
    g.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var parent = g.parentElement.getBoundingClientRect();
      function move(ev) {
        var total = s.dir === 'row' ? parent.width : parent.height;
        var pos = (s.dir === 'row' ? ev.clientX - parent.left : ev.clientY - parent.top) / total;
        var before = s.sizes.slice(0, i).reduce(function (a, b) { return a + b; }, 0);
        var pair = s.sizes[i] + s.sizes[i - 1];
        var wanted = pos - before;                       // this is where the boundary should be
        var a = Math.max(0.05, Math.min(pair - 0.05, wanted));
        var sizes = s.sizes.slice();
        sizes[i - 1] = a; sizes[i] = pair - a;
        ctx.change(N.dock.setSizes(ctx.root, s.id, sizes), { transient: true });
      }
      function up() { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); ctx.change(ctx.root); }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    return g;
  }

  N.layout = { render: render, node: node };
})(window);
