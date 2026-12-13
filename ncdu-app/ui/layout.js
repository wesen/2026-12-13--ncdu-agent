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

  // Form Skate's tab insertion and nearest-edge targets. The preview and
  // commit use the same geometry, including the tab strip above the body.
  function targetAt(x, y, source) {
    var hit = document.elementFromPoint(x, y);
    var tile = hit && hit.closest('.dock-tile');
    if (!tile) return null;
    var id = tile.dataset.tile;
    var strip = hit.closest('.tabs');
    if (strip) {
      var tabs = Array.from(strip.children);
      var i = tabs.findIndex(function (tab) {
        var b = tab.getBoundingClientRect();
        return x < b.left + b.width / 2;
      });
      if (i < 0) i = tabs.length;
      var r = strip.getBoundingClientRect();
      var left = tabs[i] ? tabs[i].getBoundingClientRect().left : tabs[tabs.length - 1].getBoundingClientRect().right;
      return {id: id, index: i, label: 'Insert tab', rect: [left - 1, r.top, 2, r.height]};
    }
    if (source.id === id && source.views.length === 1) return null;
    var b = tile.querySelector('.tilebody').getBoundingClientRect();
    if (!b.width || !b.height) return null;
    var fx = (x - b.left) / b.width, fy = (y - b.top) / b.height;
    var edges = [fx, 1 - fx, fy, 1 - fy];
    var nearest = Math.min.apply(null, edges);
    // Match Form Skate's outer 22% split zones and five-pixel drag slop.
    var side = nearest < 0.22 ? ['left', 'right', 'top', 'bottom'][edges.indexOf(nearest)] : null;
    if (!side && id === source.id) return null;
    var w = side === 'left' || side === 'right' ? b.width / 2 : b.width;
    var height = side === 'top' || side === 'bottom' ? b.height / 2 : b.height;
    return {id: id, side: side, label: side ? 'Split ' + side : 'Join tabs',
      rect: [b.left + (side === 'right' ? w : 0), b.top + (side === 'bottom' ? height : 0), w, height]};
  }

  function gesture(start, move, finish) {
    var events = new AbortController();
    var opts = {signal: events.signal};
    function end(e) { events.abort(); finish(e); }
    window.addEventListener('pointermove', function (e) { if (e.pointerId === start.pointerId) move(e); }, opts);
    window.addEventListener('pointerup', function (e) { if (e.pointerId === start.pointerId) end(e); }, opts);
    window.addEventListener('pointercancel', function (e) { if (e.pointerId === start.pointerId) end(null); }, opts);
    window.addEventListener('blur', function () { end(null); }, opts);
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape') end(null); }, opts);
  }

  function dragTab(start, view, source, ctx) {
    if (start.button !== 0 || start.target.closest('.tab-x')) return;
    start.preventDefault();
    var tab = start.currentTarget;
    var ghost, hint;
    gesture(start, function (e) {
      if (!ghost) {
        if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 5) return;
        ghost = h('div.drag-ghost', ctx.titleOf(view));
        hint = h('div.drop-hint');
        document.body.append(ghost, hint);
      }
      ghost.style.left = e.clientX + 'px';
      ghost.style.top = e.clientY + 'px';
      var target = targetAt(e.clientX, e.clientY, source);
      hint.hidden = !target;
      if (!target) return;
      hint.classList.toggle('marker', target.index != null);
      hint.textContent = target.index == null ? target.label : '';
      ['left', 'top', 'width', 'height'].forEach(function (key, i) {
        hint.style[key] = target.rect[i] + 'px';
      });
    }, function (e) {
      if (ghost) { ghost.remove(); hint.remove(); }
      if (!e || !tab.isConnected) return;
      if (!ghost) return ctx.change(N.dock.activate(ctx.root, source.id, view));
      var t = targetAt(e.clientX, e.clientY, source);
      if (t) ctx.change(t.side ? N.dock.splitWith(ctx.root, view, t.id, t.side, ctx.known)
        : N.dock.moveView(ctx.root, view, t.id, t.index, ctx.known));
    });
  }

  function tileNode(t, ctx) {
    var active = t.active || t.views[0];
    var tabs = h('div.tabs');
    const reused = ctx.reuse?.get(active);
    var body = reused || h('div.tilebody', {'data-view':active});
    var el = h('div.dock-tile', {'data-tile': t.id}, [tabs, body]);

    (t.views || []).forEach(function (v) {
      var title = ctx.titleOf(v);
      var known = ctx.known.indexOf(v) >= 0;
      var tab = h('div.tab' + (v === active ? '.on' : '') + (known ? '' : '.missing'), {
        title: title + ' · Drag to an edge to split, center to join, tab strip to reorder',
        onpointerdown: function (e) { dragTab(e, v, t, ctx); },
        onclick: function (e) { if (!e.detail) ctx.change(N.dock.activate(ctx.root, t.id, v)); },
        onauxclick: function (e) { if (e.button === 1) { e.preventDefault(); ctx.change(N.dock.closeView(ctx.root, v, ctx.known)); } },
      }, [title, h('span.tab-x', { onclick: function (e) { e.stopPropagation(); ctx.change(N.dock.closeView(ctx.root, v, ctx.known)); } }, '×')]);
      tabs.appendChild(tab);
    });

    if (!active || ctx.known.indexOf(active) < 0) {
      body.appendChild(h('div.missing-view', [
        h('b', 'missing view'), h('p', String(active)),
        h('p.muted', 'its document is not here (yet). It keeps its place in the layout.'),
      ]));
    } else {
      if (!reused) ctx.renderView(active, body);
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
      if (e.button !== 0) return;
      e.preventDefault();
      var a = g.previousElementSibling, b = g.nextElementSibling;
      var axis = s.dir === 'row' ? 'clientX' : 'clientY';
      var dimension = s.dir === 'row' ? 'width' : 'height';
      var initial = a.getBoundingClientRect()[dimension];
      var span = initial + b.getBoundingClientRect()[dimension];
      var sizes = s.sizes.slice(), pair = sizes[i - 1] + sizes[i];
      gesture(e, function (ev) {
        // Keep the existing 5% minimum within this pair, even in a nested split.
        var share = Math.max(0.05, Math.min(0.95, (initial + ev[axis] - e[axis]) / span));
        sizes[i - 1] = share * pair;
        sizes[i] = pair - sizes[i - 1];
        a.style.flexGrow = sizes[i - 1] * 1000;
        b.style.flexGrow = sizes[i] * 1000;
      }, function (up) {
        if (g.isConnected) ctx.change(up ? N.dock.setSizes(ctx.root, s.id, sizes) : ctx.root);
      });
    });
    return g;
  }

  N.layout = { render: render, node: node };
})(window);
