'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { fixture } = require('./helpers/db.js');
const { ir, pure, validate, id } = require('../lib/ir.js');
const query = require('../lib/query.js');

const F = fixture({ seed: 42 });
const BIG = { op: 'where', of: { op: 'files' }, field: 'size', cmp: 'gt', value: 1e6 };

test('files: every indexed file, largest first', () => {
  const r = query.run(F.sql, F.gen, ir.files());
  assert.equal(r.rows.length, F.idx.stats.nfiles);
  assert.ok(r.rows[0].size >= r.rows[1].size, 'ordered by size desc');
});

test('tree: only files under the prefix', () => {
  const r = query.run(F.sql, F.gen, ir.tree('/home/manuel/Videos'));
  const wrong = r.rows.filter((x) => x.path.indexOf('/home/manuel/Videos/') !== 0);
  assert.equal(wrong.length, 0);
  assert.ok(r.rows.length > 0);
});

test('dirs: the subtree of directory rows, with rolled-up bytes', () => {
  const r = query.run(F.sql, F.gen, ir.dirs('/home/manuel'));
  const root = r.rows.find((x) => x.path === '/home/manuel');
  assert.ok(root, 'the root row is included');
  assert.equal(root.size, F.idx.stats.bytes, 'alias size = bytes');
  assert.ok(r.rows.length === F.idx.dirs.length);
});

test('structured where compiles to SQL and is exact', () => {
  const n = ir.where(ir.tree('/home/manuel'), 'size', 'gt', 1e8);
  const p = query.plan(n, F.gen);
  assert.match(p.sql.sql, /WHERE size > \?/);
  assert.equal(p.ops.length, 0, 'no JS fallback');
  const r = query.run(F.sql, F.gen, n);
  assert.ok(r.rows.every((x) => x.size > 1e8));
  assert.equal(r.rows.length, F.idx.entries.filter((e) => !e.isDir && e.path.indexOf('/home/manuel/') === 0 && e.size > 1e8).length);
});

test('ext filter and grouping produce real totals', () => {
  const n = ir.groupBy(ir.where(ir.files(), 'ext', 'in', ['mp4']), 'ext');
  const r = query.run(F.sql, F.gen, n);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].key, 'mp4');
  const expected = F.idx.entries.filter((e) => !e.isDir && e.ext === 'mp4').reduce((s, e) => s + e.size, 0);
  assert.equal(r.rows[0].bytes, expected);
});

test('a JS predicate runs in the executor, after the SQL part, and says so', () => {
  const n = ir.limit(ir.whereJs(ir.tree('/home/manuel'), pure((f) => f.size > 0 && /clip-\d+\.mp4$/.test(f.path))), 5);
  const ex = query.explain(F.sql, F.gen, n);
  assert.equal(ex.filteredInJs, true);
  assert.ok(ex.scanned > 5);
  assert.equal(ex.exact, false, 'a JS predicate makes the row count an upper bound');
  assert.equal(ex.rowsUpper, 5);
  assert.equal(ex.rows, null);
  const r = query.run(F.sql, F.gen, n);
  assert.equal(r.rows.length, 5);
  assert.ok(r.rows.every((x) => /clip-\d+\.mp4$/.test(x.path)));
});

test('explain is honest about scan size and the limit', () => {
  const ex = query.explain(F.sql, F.gen, ir.limit(BIG, 10));
  const full = query.run(F.sql, F.gen, BIG).rows.length;
  assert.equal(ex.rows, Math.min(10, full));
  assert.ok(ex.scanned >= full, 'scanned counts what the plan touches');
  assert.equal(ex.bytes, 0, 'index-only: no bytes read');
  assert.ok(Array.isArray(ex.plan) && ex.plan.length > 0);
});

test('the same IR always has the same id (cache key stability)', () => {
  const a = ir.limit(ir.where(ir.files(), 'size', 'gt', 5), 3);
  const b = ir.limit(ir.where(ir.files(), 'size', 'gt', 5), 3);
  assert.equal(id(a), id(b));
  const c = ir.limit(ir.where(ir.files(), 'size', 'gt', 6), 3);
  assert.notEqual(id(a), id(c));
});

test('validation names the field and the alternatives', () => {
  const errs = validate(ir.where(ir.files(), 'sizes', 'gt', 1));
  assert.equal(errs.length, 1);
  assert.match(errs[0], /field "sizes"/);
  assert.match(errs[0], /size/);
  assert.deepEqual(validate(ir.limit(ir.files(), 10)), []);
});

test('hardlinks are not double counted by an aggregate over the index', () => {
  // find a link group, then total the bytes of both paths through a tree query
  const linked = F.idx.entries.filter((e) => e.linkKey);
  const group = linked.filter((e) => e.linkKey === linked[0].linkKey);
  const parent = group[0].parent;
  const row = F.sql.one('SELECT bytes FROM fs_dirs WHERE gen = ? AND path = ?', F.gen, parent);
  const filesThere = F.sql.all('SELECT size, link_key FROM fs_entries WHERE gen = ? AND parent = ?', F.gen, parent);
  const naive = filesThere.reduce((s, f) => s + f.size, 0);
  assert.ok(row.bytes < naive, 'the directory total counts the link once (' + row.bytes + ' < ' + naive + ')');
});
