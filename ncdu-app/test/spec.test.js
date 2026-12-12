'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../lib/spec.js');

const codes = (r) => r.issues.map((i) => i.code);
const errs = (r) => r.issues.filter((i) => i.severity === 'error');

const ok = {
  v: 1, title: 'Big media',
  blocks: [
    { kind: 'stats', span: 12, items: [{ label: 'Total', bind: { saved: 'videos' }, field: 'sum(bytes)', format: 'bytes' }] },
    { kind: 'table', span: 7, bind: { saved: 'videos' }, columns: ['path', 'size'], limit: 50 },
  ],
};

test('a good spec validates and gets its defaults', () => {
  const r = S.validate(ok);
  assert.deepEqual(errs(r), []);
  assert.equal(r.ok, true);
  assert.equal(r.spec.icon, 'chart');
  assert.equal(r.spec.refresh.on, 'gen');
  assert.equal(r.spec.blocks[1].limit, 50);
  assert.equal(r.spec.blocks[0].span, 12);
});

test('unknown kind suggests the nearest known one', () => {
  const r = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'barchart', bind: { saved: 'a' } }] });
  const issue = r.issues.find((i) => i.code === 'unknown_kind');
  assert.ok(issue, codes(r).join(','));
  assert.match(issue.message, /did you mean "bar"/);
});

test('every block needs a bind, except the prose ones', () => {
  const r = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'table', columns: ['path'] }] });
  assert.ok(codes(r).includes('missing_bind'));
  const prose = S.validate({ v: 1, title: 'x', blocks: [
    { kind: 'markdown', text: 'hello' },
    { kind: 'actions', buttons: [{ label: 'Plan', plan: { op: 'trash', of: { saved: 'a' } } }] },
    { kind: 'divider' },
  ] });
  assert.deepEqual(errs(prose), []);
});

test('a stat without a field selector says what to add', () => {
  const r = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'stats', items: [{ label: 'Total', bind: { saved: 'a' } }] }] });
  const issue = r.issues.find((i) => i.code === 'missing_field');
  assert.ok(issue);
  assert.match(issue.fix, /sum\(bytes\)/);
});

test('selector parsing accepts the documented forms and refuses others', () => {
  assert.deepEqual(S.parseSelector('sum(bytes)'), { fn: 'sum', field: 'bytes' });
  assert.deepEqual(S.parseSelector('count()'), { fn: 'count', field: null });
  assert.deepEqual(S.parseSelector('path'), { fn: 'first', field: 'path' });
  assert.equal(S.parseSelector('summ(bytes)').bad, true);
  assert.equal(S.parseSelector('sum()').bad, true);
  const r = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'stats', items: [{ label: 'T', bind: { saved: 'a' }, field: 'summ(bytes)' }] }] });
  assert.ok(codes(r).includes('bad_field'));
});

test('the caps are enforced: blocks, span, rows, table limit, text', () => {
  const nine = S.validate({ v: 1, title: 'x', blocks: new Array(9).fill(0).map(() => ({ kind: 'table', bind: { saved: 'a' }, columns: ['path'] })) });
  assert.ok(codes(nine).includes('too_many'));
  const wide = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'table', span: 13, bind: { saved: 'a' }, columns: ['path'] }] });
  assert.ok(codes(wide).includes('too_wide'));
  const rows = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'table', bind: { rows: new Array(201).fill({ path: 'a' }) }, columns: ['path'] }] });
  assert.ok(codes(rows).includes('too_many_rows'));
  const long = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'markdown', text: 'x'.repeat(5000) }] });
  assert.ok(codes(long).includes('too_large'));
});

test('charts demand an explicit field map instead of guessing x and y', () => {
  const r = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'bar', bind: { saved: 'by-ext' } }] });
  const issue = r.issues.find((i) => i.code === 'missing_map');
  assert.ok(issue);
  assert.match(issue.fix, /label: "…", value: "…"/);
  const good = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'bar', bind: { saved: 'by-ext' }, map: { label: 'key', value: 'bytes' } }] });
  assert.deepEqual(errs(good), []);
});

test('a literal-only tile validates but warns: there is no query behind the numbers', () => {
  const r = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'stat', label: 'Total', bind: { value: 42 } }] });
  assert.equal(errs(r).length, 0);
  assert.ok(codes(r).includes('literal_only'));
});

test('the version gate and the title gate are first-class', () => {
  assert.ok(codes(S.validate({ v: 2, title: 'x', blocks: [] })).includes('unknown_version'));
  assert.ok(codes(S.validate({ v: 1, blocks: [] })).includes('missing_title'));
  assert.ok(codes(S.validate({ v: 1, title: 'x' })).includes('no_blocks'));
});

test('a button does exactly one thing', () => {
  const r = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'actions', buttons: [{ label: 'b', plan: { op: 'trash', of: { saved: 'a' } }, ask: 'why?' }] }] });
  assert.ok(codes(r).includes('bad_button'));
});

test('the spec doc is generated from the registry, so it cannot go stale', () => {
  const d = S.doc();
  const prompt = d.toPrompt();
  for (const k of Object.keys(S.BLOCKS)) assert.ok(prompt.indexOf(k) >= 0, k + ' is in the prompt');
  assert.ok(d.completions.length === Object.keys(S.BLOCKS).length);
});

test('a stat that binds rows must name its number, and the selector is checked', () => {
  const missing = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'stat', label: 'Total', bind: { saved: 'a' } }] });
  assert.ok(missing.issues.some((i) => i.code === 'missing_field'));
  const bad = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'stat', label: 'Total', bind: { saved: 'a' }, field: 'summ(bytes)' }] });
  assert.ok(bad.issues.some((i) => i.code === 'bad_field'));
  const ok = S.validate({ v: 1, title: 'x', blocks: [{ kind: 'stat', label: 'Total', bind: { saved: 'a' }, field: 'sum(bytes)' }] });
  assert.deepEqual(errs(ok), []);
});
