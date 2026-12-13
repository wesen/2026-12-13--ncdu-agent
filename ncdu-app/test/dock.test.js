'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../lib/dock.js');

const KNOWN = ['nav', 'tree', 'files', 'inspector', 'agent', 'checks', 'dupes', 'queries', 'docs', 'timeline', 'tile:a', 'tile:b'];
const norm = (l) => D.normalize(l, KNOWN, { park: true });

test('a fresh layout normalizes to itself', () => {
  const l = norm(D.split('row', [D.tile(['nav', 'tree']), D.split('col', [D.tile(['agent']), D.tile(['files'])])], [0.4, 0.6]));
  assert.equal(l.root.t, 'split');
  assert.equal(l.root.kids.length, 2);
  assert.equal(l.root.sizes.reduce((a, b) => a + b, 0).toFixed(6), '1.000000');
});

test('sizes and duplicate views are repaired', () => {
  const broken = { t: 'split', id: 's1', dir: 'row', kids: [
    { t: 'tile', id: 't1', views: ['nav', 'nav', 'tree'], active: 'nope' },
    { t: 'tile', id: 't2', views: ['tree', 'agent'], active: 'agent' },
  ], sizes: [0, 3] };
  const l = norm(broken);
  assert.deepEqual(l.root.kids[0].views, ['nav', 'tree']);
  assert.equal(l.root.kids[0].active, 'nav');
  assert.deepEqual(l.root.kids[1].views, ['agent'], 'tree was taken by the first tile');
  assert.ok(l.root.sizes.every((s) => s > 0));
});

test('a single-child split collapses and same-direction splits merge', () => {
  const l = norm({ t: 'split', id: 's1', dir: 'row', kids: [
    { t: 'split', id: 's2', dir: 'row', kids: [
      { t: 'tile', id: 't1', views: ['nav'] },
      { t: 'tile', id: 't2', views: ['tree'] },
    ], sizes: [0.5, 0.5] },
    { t: 'tile', id: 't3', views: ['agent'] },
  ], sizes: [0.5, 0.5] });
  assert.equal(l.root.kids.length, 3, 'the nested row split merged');
  assert.ok(l.root.kids.every((k) => k.t === 'tile'));
});

test('unknown views are parked, not lost: the tab keeps its place in the layout', () => {
  const l = norm({ t: 'split', id: 's1', dir: 'row', kids: [
    { t: 'tile', id: 't1', views: ['nav', 'tile:gone'] },
    { t: 'tile', id: 't2', views: ['tile:also-gone'] },
  ], sizes: [0.5, 0.5] });
  assert.deepEqual(l.parked, ['tile:gone', 'tile:also-gone']);
  assert.equal(l.root.t, 'split', 'both tiles survive, because a parked ref still holds a tab');
  assert.deepEqual(l.root.kids[0].views, ['nav', 'tile:gone'], 'the ref stays where the person put it');
});

test('park:false drops unknowns (loading a layout from a newer version)', () => {
  const l = D.normalize({ t: 'tile', id: 't1', views: ['nav', 'tile:gone'] }, KNOWN, { park: false });
  assert.deepEqual(l.root.views, ['nav']);
  assert.deepEqual(l.parked, []);
});

test('moving a tab within its tile and across tiles keeps one copy', () => {
  const base = norm(D.split('row', [D.tile(['nav', 'tree', 'files']), D.tile(['agent'])], [0.5, 0.5])).root;
  const t1 = D.tilesOf(base)[0], t2 = D.tilesOf(base)[1];
  const within = D.moveView(base, 'files', t1.id, 0, KNOWN);
  assert.deepEqual(D.tilesOf(within)[0].views, ['files', 'nav', 'tree']);
  const across = D.moveView(within, 'tree', t2.id, null, KNOWN);
  assert.deepEqual(D.tilesOf(across)[0].views, ['files', 'nav']);
  assert.deepEqual(D.tilesOf(across)[1].views, ['agent', 'tree']);
  assert.equal(D.openViews(across).filter((v) => v === 'tree').length, 1);
});

test('dragging a tab to an edge replaces the target with a split, on the right side', () => {
  const base = norm(D.split('row', [D.tile(['nav', 'tree']), D.tile(['agent'])], [0.5, 0.5])).root;
  const t1 = D.tilesOf(base)[0].id;
  const out = D.splitWith(base, 'tree', t1, 'left', KNOWN);
  assert.equal(out.kids.length, 3, 'a same-direction split merges into the parent row');
  assert.deepEqual(D.tilesOf(out)[0].views, ['tree'], 'the dragged tab is first on the left');
  assert.deepEqual(D.tilesOf(out)[1].views, ['nav'], 'the target tile follows it');
  assert.equal(out.sizes.reduce((a, b) => a + b, 0).toFixed(6), '1.000000');
});

test('closing the last view of a tile removes the tile and keeps the tree valid', () => {
  const base = norm(D.split('row', [D.tile(['nav']), D.tile(['agent'])], [0.5, 0.5])).root;
  const out = D.closeView(base, 'agent', KNOWN);
  assert.equal(out.t, 'tile', 'one tile left: the split collapsed');
  assert.deepEqual(out.views, ['nav']);
});

test('adding a view lands next to its neighbours', () => {
  const base = norm(D.split('row', [D.tile(['nav', 'tree']), D.tile(['agent', 'checks'])], [0.5, 0.5])).root;
  const out = D.addView(base, 'files', KNOWN, ['tree']);
  assert.ok(D.tileOf(out, 'files').views.indexOf('tree') >= 0, 'files joined the tree tile');
});

test('setSizes normalizes the gutter drag', () => {
  const base = norm(D.split('row', [D.tile(['nav']), D.tile(['agent'])], [0.5, 0.5])).root;
  const out = D.setSizes(base, base.id, [3, 1]);
  assert.equal(out.sizes[0].toFixed(3), '0.750');
  assert.equal(out.sizes[1].toFixed(3), '0.250');
});

test('restore puts a parked view back once it is known again', () => {
  const l = norm({ t: 'tile', id: 't1', views: ['nav', 'tile:c'] });
  assert.deepEqual(l.parked, ['tile:c']);
  assert.ok(D.openViews(l.root).indexOf('tile:c') >= 0, 'the tab was kept in place');
  const back = D.restore(D.closeView(l.root, 'tile:c', KNOWN), l.parked, KNOWN.concat(['tile:c']));
  assert.ok(D.openViews(back).indexOf('tile:c') >= 0, 'and can be reopened');
});

test('a restored dock repairs conflicting identifiers and can split in every direction', () => {
  const root = norm(D.split('row', [D.tile(['nav','files']),D.tile(['agent'])])).root;
  root.kids[0].id = root.kids[1].id;
  const fixed = norm(root).root;
  assert.notEqual(fixed.kids[0].id, fixed.kids[1].id);
  for (const side of ['left','right','top','bottom']) {
    const next = D.splitWith(fixed, 'files', fixed.kids[1].id, side, KNOWN);
    const restored = norm(JSON.parse(JSON.stringify(next))).root;
    assert.deepEqual(restored,next);
    assert.equal(D.tilesOf(restored).length,3);
    const order=D.openViews(restored);
    assert.equal(order.indexOf('files') < order.indexOf('agent'), ['left','top'].includes(side));
  }
});
