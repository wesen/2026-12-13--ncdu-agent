// dock.js — the layout: a tree of `tile` and `split` nodes, and the operations on it.
// The grammar is form-skate-workbench's (tile/split + normalize); two changes:
//   * normalize keeps unknown view refs in place and reports them as `parked`, because a
//     dynamic `tile:<id>` is unknown while its document is in flight;
//   * ids are derived from a counter, not Math.random(), so a layout diff is testable.
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).dock = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var seq = 0;
  function nid(p) { seq += 1; return p + String(seq).padStart(3, '0'); }

  function tile(views, active) {
    var v = (views || []).slice();
    return { t: 'tile', id: nid('t'), views: v, active: active == null ? (v[0] || null) : active };
  }
  function split(dir, kids, sizes) {
    var k = kids || [];
    return { t: 'split', id: nid('s'), dir: dir === 'col' ? 'col' : 'row', kids: k, sizes: sizes || k.map(function () { return 1 / Math.max(1, k.length); }) };
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function walk(n, fn, parent) { if (!n) return; fn(n, parent || null); if (n.t === 'split') (n.kids || []).forEach(function (k) { walk(k, fn, n); }); }
  function tilesOf(n) { var out = []; walk(n, function (x) { if (x && x.t === 'tile') out.push(x); }); return out; }
  function findNode(n, id) { var r = null; walk(n, function (x) { if (x.id === id) r = x; }); return r; }
  function tileOf(n, view) { return tilesOf(n).filter(function (t) { return t.views.indexOf(view) >= 0; })[0] || null; }
  function openViews(n) { return tilesOf(n).reduce(function (a, t) { return a.concat(t.views); }, []); }

  // normalize(root, known, {park}) → {root, parked[]}
  function normalize(root, known, opts) {
    opts = opts || {};
    var parked = [];
    // A restored layout may already contain ids the page counter will issue.
    var ids = new Set();
    function unique(id, prefix) {
      while (!id || ids.has(id)) id = nid(prefix);
      ids.add(id);
      return id;
    }
    var seen = {};
    var knownSet = {};
    (known || []).forEach(function (k) { knownSet[k] = true; });

    function fix(x) {
      if (!x || typeof x !== 'object') return null;
      if (x.t === 'tile') {
        if (x.dead) return null;
        var views = [];
        (x.views || []).forEach(function (v) {
          if (typeof v !== 'string') return;
          var isKnown = knownSet[v] || opts.allowUnknown === true;
          if (!isKnown && !opts.park) return;           // an old layout: drop what we cannot render
          if (seen[v]) return;                          // dedupe across the tree
          seen[v] = true;
          if (!isKnown) parked.push(v);
          views.push(v);
        });
        var active = views.indexOf(x.active) >= 0 ? x.active : (views[0] || null);
        return { t: 'tile', id: unique(x.id, 't'), views: views, active: active };
      }
      if (x.t === 'split') {
        var dir = x.dir === 'col' ? 'col' : 'row';
        var kids = [], sizes = [];
        (x.kids || []).forEach(function (k, i) {
          var f = fix(k);
          if (!f) return;
          var sz = Number(x.sizes && x.sizes[i]) > 0 ? Number(x.sizes[i]) : 1 / Math.max(1, (x.kids || []).length);
          if (f.t === 'tile' && !f.views.length) return;                     // empty tile
          if (f.t === 'split' && f.dir === dir) {                            // merge same-direction splits
            f.kids.forEach(function (kk, j) { kids.push(kk); sizes.push(sz * f.sizes[j]); });
          } else { kids.push(f); sizes.push(sz); }
        });
        if (!kids.length) return null;
        if (kids.length === 1) return kids[0];                               // collapse
        var tot = sizes.reduce(function (a, b) { return a + b; }, 0) || 1;
        return { t: 'split', id: unique(x.id, 's'), dir: dir, kids: kids, sizes: sizes.map(function (s) { return s / tot; }) };
      }
      return null;
    }

    var out = fix(root) || tile([]);
    // parking is deduped and stable
    var uniq = [];
    parked.forEach(function (v) { if (uniq.indexOf(v) < 0) uniq.push(v); });
    return { root: out, parked: uniq };
  }

  function takeOut(root, view) {
    var t = tileOf(root, view);
    if (!t) return;
    var i = t.views.indexOf(view);
    t.views.splice(i, 1);
    if (t.active === view) t.active = t.views[Math.min(i, t.views.length - 1)] || null;
    return t;
  }

  function moveView(layout, view, tileId, index, known) {
    var r = clone(layout), dst = findNode(r, tileId);
    if (!dst || dst.t !== 'tile') return layout;
    var src = tileOf(r, view);
    if (src && src.id === dst.id) {
      var i = dst.views.indexOf(view);
      dst.views.splice(i, 1);
      var j = index == null ? dst.views.length : index > i ? index - 1 : index;
      dst.views.splice(Math.max(0, Math.min(j, dst.views.length)), 0, view);
    } else {
      takeOut(r, view);
      dst.views.splice(index == null ? dst.views.length : Math.max(0, Math.min(index, dst.views.length)), 0, view);
    }
    dst.active = view;
    return normalize(r, known, { park: true }).root;
  }

  function splitWith(layout, view, tileId, side, known) {
    var r = clone(layout), dst = findNode(r, tileId);
    if (!dst || dst.t !== 'tile') return layout;
    var src = tileOf(r, view);
    if (src && src.id === dst.id && dst.views.length === 1) return layout;
    takeOut(r, view);
    var nt = tile([view]);
    var dir = side === 'left' || side === 'right' ? 'row' : 'col';
    var first = side === 'left' || side === 'top';
    var copy = clone(dst);
    Object.keys(dst).forEach(function (k) { delete dst[k]; });
    Object.assign(dst, split(dir, first ? [nt, copy] : [copy, nt], [0.5, 0.5]));
    return normalize(r, known, { park: true }).root;
  }

  function closeView(layout, view, known) {
    var r = clone(layout);
    takeOut(r, view);
    return normalize(r, known, { park: true }).root;
  }

  function activate(layout, tileId, view) {
    var r = clone(layout), t = findNode(r, tileId);
    if (t && t.views.indexOf(view) >= 0) t.active = view;
    return r;
  }

  function addView(layout, view, known, nearViews) {
    var r = clone(layout), ts = tilesOf(r);
    if (!ts.length) return tile([view]);
    if (tileOf(r, view)) { var existing = tileOf(r, view); existing.active = view; return normalize(r, known, { park: true }).root; }
    var t = null;
    (nearViews || []).some(function (n) { t = ts.filter(function (x) { return x.views.indexOf(n) >= 0; })[0] || null; return !!t; });
    if (!t) t = ts.reduce(function (a, b) { return b.views.length > a.views.length ? b : a; }, ts[0]);
    t.views.push(view);
    t.active = view;
    return normalize(r, known, { park: true }).root;
  }

  function setSizes(layout, splitId, sizes) {
    var r = clone(layout), n = findNode(r, splitId);
    if (!n || n.t !== 'split' || sizes.length !== n.kids.length) return layout;
    var tot = sizes.reduce(function (a, b) { return a + (b > 0 ? b : 0); }, 0) || 1;
    n.sizes = sizes.map(function (s) { return Math.max(0.02, (s > 0 ? s : 0) / tot); });
    return r;
  }

  function restore(layout, parked, known) {
    // put back what we can, next to its neighbours, without disturbing the rest
    var out = layout;
    (parked || []).forEach(function (v) {
      if (known.indexOf(v) >= 0) out = addView(out, v, known, []);
    });
    return out;
  }

  return { tile: tile, split: split, normalize: normalize, tilesOf: tilesOf, tileOf: tileOf,
    openViews: openViews, findNode: findNode, moveView: moveView, splitWith: splitWith,
    closeView: closeView, activate: activate, addView: addView, setSizes: setSizes, restore: restore, nid: nid };
});
