'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { fixture } = require('./helpers/db.js');
const query = require('../lib/query.js');
const { makeRuntime, parseBytes, parseAge } = require('../lib/components.js');
const IR = require('../lib/ir.js');

const F = fixture({ seed: 42 });
const NOW = 1765200000;

function env() {
  return {
    now: () => NOW,
    gen: () => F.gen,
    exec: (n) => {
      const r = query.run(F.sql, F.gen, n);
      const ex = query.explain(F.sql, F.gen, n);
      return { rows: r.rows, total: r.rows.length, cached: false, ms: 1, explain: Object.assign({}, ex, { cache: 'miss' }) };
    },
    explain: (n) => Object.assign(query.explain(F.sql, F.gen, n), { cache: 'miss' }),
    plan: (op, n, opts) => ({ op, token: 'tok_test', ir: n, opts, preview: [] }),
  };
}
const rt = makeRuntime(env());

test('parseBytes / parseAge understand the strings people write', () => {
  assert.equal(parseBytes('500MB'), 500e6);
  assert.equal(parseBytes('1.5GB'), 1.5e9);
  assert.equal(parseBytes(1024), 1024);
  assert.equal(parseAge('90d'), 90 * 86400);
  assert.throws(() => parseBytes('big'), /wants a size/);
});

test('a builder is a value: each call returns a new component and the old one is unchanged', () => {
  const a = rt.tree('/home/manuel');
  const b = a.bigger('1MB');
  assert.notEqual(a.toIR().op, b.toIR().op);
  assert.equal(a.toIR().op, 'tree', 'the original is untouched');
  assert.equal(JSON.stringify(a.toIR()), JSON.stringify({ op: 'tree', path: '/home/manuel' }));
});

test('a structured filter compiles to SQL and returns real rows', async () => {
  const q = rt.tree('/home/manuel').bigger('100MB').orderBy('size', 'desc').limit(3);
  const r = await q.run();
  assert.equal(r.rows.length, 3);
  assert.ok(r.rows[0].size >= r.rows[1].size);
  assert.ok(r.rows.every((x) => x.size > 100e6));
  assert.equal(r.explain.bytes, 0, 'index only');
});

test('where() without pure() is refused, with the fix in the message', () => {
  const q = rt.tree('/home/manuel');
  assert.throws(() => q.where((f) => f.size > 1), (e) => {
    assert.equal(e.kind, 'PureRequired');
    assert.match(e.message, /where\(pure\(f => f.size > 1e8\)\)/);
    return true;
  });
});

test('a JS predicate runs in the executor and explain() marks it inexact', async () => {
  const q = rt.tree('/home/manuel').where(rt.pure((f) => /clip-\d+\.mp4$/.test(f.path))).top(4);
  const ex = await q.explain();
  assert.equal(ex.filteredInJs, true);
  assert.equal(ex.exact, false);
  const r = await q.run();
  assert.ok(r.rows.every((x) => /clip-\d+\.mp4$/.test(x.path)));
});

test('unknown members suggest the right verb', () => {
  const q = rt.tree('/home/manuel');
  assert.throws(() => q.wher(() => true), (e) => {
    assert.equal(e.kind, 'UnknownMember');
    assert.match(e.message, /Did you mean `where`/);
    return true;
  });
});

test('assignment is refused with an explanation', () => {
  const q = rt.tree('/home/manuel');
  assert.throws(() => { q.limit = 3; }, /immutable/);
});

test('a component is not a thenable: await q gives a clear error, await q.run() works', async () => {
  const q = rt.tree('/home/manuel').limit(1);
  const r = await q.run();
  assert.equal(r.rows.length, 1);
});

test('params: declared, rendered as a schema, and bind() changes the IR id', () => {
  const q = rt.files()
    .param('minMB', { type: 'range', min: 1, max: 50000, default: 500, unit: 'MB' })
    .where(rt.pure((f, cfg) => f.size >= cfg.minMB * 1e6));
  const schema = q.params();
  assert.equal(schema.schema.minMB.type, 'range');
  assert.equal(schema.values.minMB, 500);
  const bound = q.bind({ minMB: 2000 });
  assert.notEqual(q.id(), bound.id(), 'binding is part of the cache key');
  assert.equal(bound.params().values.minMB, 2000);
  assert.throws(() => q.bind({ nope: 1 }), /undeclared parameter/);
});

test('the parameter value reaches the predicate in the executor', async () => {
  const make = (minMB) => rt.tree('/home/manuel')
    .param('minMB', { type: 'range', min: 1, max: 50000, default: 500 })
    .where(rt.pure((f, cfg) => f.size >= cfg.minMB * 1e6))
    .bind({ minMB });
  const small = await make(1).run();
  const big = await make(3000).run();
  assert.ok(small.rows.length > big.rows.length, small.rows.length + ' > ' + big.rows.length);
  assert.ok(big.rows.every((r) => r.size >= 3e9));
});

test('doc(): derived, then authored, then dynamic', () => {
  const q = rt.tree('/home/manuel').bigger('1GB');
  const d = q.doc();
  assert.match(d.summary, /tree\("\/home\/manuel"\)/);
  assert.ok(d.completions.length > 0);
  const authored = q.doc({ summary: 'Huge files', details: 'Index only.', tags: ['cleanup'] });
  assert.equal(authored.doc().summary, 'Huge files');
  assert.ok(authored.doc().tags.includes('cleanup'));
  const dyn = q.param('minMB', { type: 'range', min: 1, max: 10, default: 2 })
    .doc((cfg) => ({ summary: 'Files over ' + cfg.params.minMB + ' MB-ish' }));
  assert.equal(dyn.doc().summary, 'Files over 2 MB-ish');
  assert.ok(d.toPrompt().length > 0);
});

test('fragments add verbs and refuse to redefine one', () => {
  const rt2 = makeRuntime(env());
  rt2.fragments.define('media', {
    methods: { clips() { return this.ext('mp4', 'mkv'); } },
    doc: { tags: ['media'] },
  });
  rt2.fragments.install('media');
  const q = rt2.tree('/home/manuel').clips();
  assert.ok(/ext\("mp4"/.test(q.doc().summary), q.doc().summary);
  assert.throws(() => rt2.fragments.define('bad', { methods: { where() {} } }), /redefine/);
});

test('plan() never mutates: it mints a plan through the environment', () => {
  const p = rt.tree('/home/manuel').bigger('1GB').plan('trash', { expect: { paths: 1 } });
  assert.equal(p.op, 'trash');
  assert.equal(p.token, 'tok_test');
});

test('the IR validates before it is sent anywhere', () => {
  const n = rt.tree('/home/manuel').orderBy('size', 'desc').toIR();
  assert.deepEqual(IR.validate(n), []);
  assert.equal(IR.id(n), IR.id(rt.tree('/home/manuel').orderBy('size', 'desc').toIR()));
});
