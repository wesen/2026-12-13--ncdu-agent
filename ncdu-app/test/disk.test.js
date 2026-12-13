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

test('first scan distinguishes an unpublished index from an idle scanner', async () => {
  const x = fixture(() => page(file('visible')));
  assert.throws(() => x.index.run(ir.files()), /scan a directory first/);
  x.index.start(x.ctx);
  assert.throws(() => x.index.run(ir.files()), /first scan is running/);
  await x.drain();
  assert.equal(x.index.run(ir.files()).rows.length, 1);
  x.db.close();
});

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

test('private SQL membership, exact paths and file activity on the returned page', async () => {
  const x = fixture(async (p) => {
    if (p === '.') return page(dir('a_%'), dir('a_%0'), dir('.venv'));
    if (p === 'a_%') return page(dir('sub'), { ...file('old'), mtime: 3 });
    if (p === 'a_%/sub') return page({ ...file('z'), mtime: 9 }, { ...file('a'), mtime: 9 });
    if (p === '.venv') return page();
    return page({ ...file('newer'), mtime: 30 });
  });
  x.index.start(x.ctx);
  await x.drain();
  const rt = require('../lib/components').makeRuntime({
    disk: true, gen: x.index.current, exec: n => x.index.run(n)
  });
  const q = rt.dirs('/demo').where('name', 'in', ['a_%', '.venv']);
  const r = await q.orderBy('alloc','desc').limit(1).withActivity().run();
  assert.equal(r.total, 2);
  assert.equal(r.rows.length, 1);
  const [d] = r.rows;
  assert.equal(d.path, '/demo/a_%');
  assert.deepEqual([d.oldestFileMtime,d.newestFileMtime,d.newestFilePath], [3,9,'/demo/a_%/sub/a']);
  assert.equal(q.toIR().activity, undefined);
  const exact = rt.dirs('/demo').where('path','in',['/demo/a_%','/demo/.venv']).limit(2).withActivity();
  const rows = (await exact.run()).rows;
  assert.equal(rows.length,2);
  assert.equal(rows.find(d=>d.name==='.venv').newestFilePath,null);
  assert.throws(()=>x.index.run(q.withActivity().toIR()), /limited directory/);
  assert.throws(()=>rt.files().at('/demo'), /no `at`/);
  assert.throws(()=>rt.files().under([]),/exact rows/);
  assert.throws(()=>q.where(rt.pure(f=>true)), /No JavaScript/);
  assert.throws(()=>q.where('name; SELECT','eq','x'), /field/);
  assert.match(exact.help(),/newestFilePath/);
  assert.match(rt.help('where'),/comparison/);
  assert.ok(rt.help.search('multiple directories').includes('paths'));
  assert.ok(rt.help.search('last modified').includes('activity'));
  assert.doesNotMatch(q.doc().toPrompt(),/pure\(|older\(/);
  const g = rt.files().groupBy('ext').limit(2);
  assert.match(g.doc().returns,/key, bytes, alloc, files/);
  assert.deepEqual(Object.keys((await g.run()).rows[0]), ['key','bytes','alloc','files']);
  x.db.close();
});

test('empty excluded page preserves pagination and marks ancestor totals partial', async () => {
  const x = fixture(async (dirName, cursor) => {
    if (dirName === '.') return page(dir('child'));
    if (!cursor) return { entries: [], excluded: true, next: 'more' };
    return page(file('visible'));
  });
  x.index.start(x.ctx);
  await x.drain();
  assert.equal(x.index.status().totals.scanned, 2);
  assert.equal(x.index.status().files, 1);
  assert.equal(x.index.run(ir.files()).explain.partial, true);
  assert.deepEqual(x.sql.all('SELECT * FROM fs_errors'), []);
});
