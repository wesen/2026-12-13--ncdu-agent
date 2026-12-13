'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sqlApi } = require('./helpers/db');
const { scanner } = require('../lib/disk');
const { ir } = require('../lib/ir');
const { buildIndex } = require('../lib/index');

function fixture(walk) {
  const db = open();
  const sql = sqlApi(db);
  let next;
  const ctx = { now: 1 };
  const alarm = {
    at(at, name, data) {
      next = data;
    },
  };
  const index = scanner(sql, alarm, { walk }, { sleep: async () => {} });
  async function tick() {
    const data = next;
    next = null;
    await index.step(ctx, data);
  }
  async function drain() {
    while (next) await tick();
  }
  return { index, ctx, tick, drain, sql, db };
}
const dir = (name) => ({ name, kind: 'dir' });
const file = (name, linkKey = '') => ({
  name,
  kind: 'file',
  mtime: 1,
  nlink: linkKey ? 2 : 1,
  linkKey,
  size: 8192,
  alloc: 8192,
});
const page = (...entries) => ({ entries, next: '' });

test('ownership across pages, deep partial and literal prefix', async () => {
  const x = fixture(async (d, c) => {
    if (d === '.')
      return c
        ? page(file('a', '1:9'), {
            ...file('sparse'),
            size: 65536,
            alloc: 4096,
          })
        : { entries: [file('z', '1:9'), dir('a_%'), dir('abX')], next: 'next' };
    if (d === 'a_%') return page(dir('deep'));
    if (d === 'a_%/deep') throw new Error('hostfs: cannot enumerate directory');
    return page(file('b'));
  });
  x.index.start(x.ctx);
  await x.drain();
  const st = x.index.status();
  assert.equal(st.state, 'complete');
  assert.deepEqual(
    [st.totals.bytes, st.totals.alloc, st.totals.scanned, st.totals.nfiles],
    [81920, 20480, 2, 4],
  );
  const top = x.index.run(ir.limit(ir.orderBy(ir.files(), 'size', 'desc'), 1));
  assert.equal(top.total, 4);
  assert.equal(top.rows.length, 1);
  assert.equal(top.explain.rows, 1);
  assert.equal(x.index.explain(ir.dirs('/demo/a_%')).matched, 2);
  assert.equal(x.index.run(ir.tree('/demo/a_%')).rows.length, 0);
  assert.equal(x.index.run(ir.dirs('/demo/a_%')).rows.length, 2);
  assert.throws(
    () => x.index.run(ir.limit(ir.whereJs(ir.files(), 'x=>true'), 1)),
    /declarative/,
  );
  assert.throws(
    () => x.index.run(ir.groupBy(ir.files(), { src: 'x=>x' })),
    /declarative/,
  );
  assert.equal(
    buildIndex({
      base: '/demo',
      entries: [{ path: '/demo/x/y', isDir: true, err: 'EACCES' }],
    }).dirs.find((d) => d.path === '/demo').scanned,
    2,
  );
  x.db.close();
});
test('late work cannot supersede cancellation or publish a failed generation', async () => {
  let deliver;
  const x = fixture(() => page(file('a')));
  x.index.start(x.ctx);
  await x.drain();
  const blocked = scanner(
    x.sql,
    {
      at() {
        throw new Error('stale alarm');
      },
    },
    {
      walk: () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    },
  );
  x.index.start(x.ctx);
  const job = blocked.step(x.ctx, { gen: 2 });
  x.index.cancel(x.ctx, 2);
  x.index.start(x.ctx);
  deliver(page(file('stale')));
  await job;
  assert.equal(x.index.run(ir.files()).gen, 1);
  await x.drain();
  assert.equal(x.index.run(ir.files()).gen, 3);
  assert.equal(x.sql.one('SELECT count(*) n FROM fs_entries WHERE gen=2').n, 0);
  x.index.start(x.ctx);
  await scanner(x.sql, {}, null).step(x.ctx, { gen: 4 });
  assert.equal(x.index.status().state, 'failed');
  assert.equal(x.index.status().current, 3);
  x.db.close();
});
test('wide directory and deep rollups cross SQL batches', async () => {
  const names = Array.from({ length: 401 }, (_, i) => String(i));
  const x = fixture((d) =>
    d === '.' ? page(...names.map(dir)) : page(file('entry')),
  );
  x.index.start(x.ctx);
  await x.drain();
  assert.equal(x.index.status().totals.bytes, names.length * 8192);
  assert.equal(x.index.status().totals.ndirs, names.length);
  assert.equal(
    x.index.run(ir.limit(ir.orderBy(ir.files(), 'size', 'desc'), 3)).rows
      .length,
    3,
  );
  x.db.close();
});
