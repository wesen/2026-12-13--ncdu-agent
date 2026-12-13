'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sqlApi } = require('./helpers/db');
const { makeRuntime } = require('../lib/components');

function fixture() {
  const db = open(), sql = sqlApi(db);
  const routes = require('../lib/ingest').routes(sql, require('node:crypto'));
  const index = require('../lib/disk').index(sql);
  function send(route, body, source = 'pc', id = 'a'.repeat(32)) {
    const ctx = { now: 123, visitor: { claims: { source } }, fail(code, msg) { throw Error(msg); } };
    const key = route === 'open' ? 'POST /api/scans' : route === 'get' ?
      'GET /api/scans/:id' : 'POST /api/scans/:id/' + route;
    db.exec('BEGIN');
    try {
      const result = routes[key].run(ctx, {params:{id}, body:JSON.stringify(body)}).json;
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return {db, index, send};
}

const header = {v:2, id:'a'.repeat(32), source:'pc'};
const file = (path,mtime) => {
  const at = path.lastIndexOf('/');
  return [at < 0 ? '/demo' : '/demo/' + path.slice(0,at),path.slice(at+1),'',1,1,mtime,1];
};
const dir = (path,nfiles,ndirs,scanned=1) => {
  const at = path.lastIndexOf('/');
  return [path ? '/demo'+path.slice(0,at) : null,path ? path.slice(at+1) : 'demo',
    path.split('/').length-1,nfiles,nfiles,nfiles,ndirs,0,scanned];
};

test('authorized immutable uploads, retry receipts and publication order', () => {
  const {db,index,send} = fixture();
  assert.throws(() => send('open',header,null), /publisher/);
  assert.throws(() => send('open',header,'other'), /wrong/);
  assert.equal(send('open',header).gen,1);
  assert.throws(() => send('get',null,'other'), /unknown/);
  const files = {batch:0,rows:[file('a',1)]};
  assert.throws(() => send('files',{...files,batch:1}), /expected batch/);
  assert.throws(() => send('files',{batch:0,rows:[file('../private',1)]}), /invalid files/);
  assert.throws(() => send('files',{batch:0,rows:[file('a',1),file('a',2)]}), /UNIQUE/);
  assert.equal(send('get').next,0);
  assert.equal(send('files',files).files,1);
  assert.equal(send('open',header).next,1);
  assert.equal(send('files',files).next,1);
  assert.throws(() => send('errors',files), /changed/);
  assert.throws(() => send('files',{batch:0,rows:[file('a',2)]}), /changed/);
  const counts = {files:1,dirs:1,errors:1,batches:3};
  assert.throws(() => send('complete',counts), /counts/);
  send('errors',{batch:1,rows:[['/demo/b','inaccessible']]});
  send('dirs',{batch:2,rows:[dir('',1,0,2)]});
  assert.equal(index.current(),0);
  const second = 'b'.repeat(32);
  send('open',{...header,id:second,source:'other'},'other');
  send('dirs',{batch:0,rows:[dir('',0,0)]},'other',second);
  send('complete',{batches:1,files:0,dirs:1,errors:0},'other',second);
  assert.equal(index.current(),2);
  assert.throws(() => index.current({source:'pc'}), /No completed/);
  assert.equal(send('complete',counts).state,'complete');
  assert.equal(send('complete',counts).gen,1);
  assert.equal(send('files',files).files,1);
  assert.throws(() => send('files',{...files,batch:3}), /already complete/);
  assert.equal(index.current(),2);
  assert.equal(index.snapshots().length,2);
  const rt = makeRuntime({disk:true});
  for (const q of [rt.source('pc').at(1),rt.source('pc').latest()]) {
    const ir = JSON.parse(JSON.stringify(q.files().limit(1).toIR()));
    assert.equal(index.run(ir).rows[0].path,'/demo/a');
    assert.equal(index.explain(ir).partial,true);
    assert.equal(index.run(ir).source,'pc');
  }
  assert.throws(() => index.run(rt.source('pc').at(2).files().toIR()), /No completed/);
  db.close();
});

test('SQL rejects a mixed batch atomically and enforces v2 row domains', () => {
  const {db,send,index} = fixture();
  assert.throws(() => send('open',{...header,v:1}), /version 2/);
  send('open',header);
  const valid = file('good',-1);
  for (const [pos, bad] of [
    [0,'/demo2'],[0,'/demo/..'],[0,'/demo/./x'],[0,'/demo//a'],[0,'/demo/'],
    [0,null],[1,''],[1,'.'],[1,'..'],[1,'a/b'],[1,'x\0y'],[1,'\ud800'],
    [2,'a.b'],[3,false],[3,'1'],[4,-1],[4,1.5],[5,2**53],[6,0],
  ]) {
    const row = file('bad',1);
    row[pos] = bad;
    assert.throws(() => send('files',{batch:0,rows:[valid,row]}), /invalid files|UTF-8/);
  }
  for (const row of [valid.slice(1),valid.concat(0),{},null]) {
    assert.throws(() => send('files',{batch:0,rows:[valid,row]}));
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM fs_entries').get().n,0);
  assert.equal(send('get').next,0);
  assert.throws(() => send('dirs',{batch:0,rows:[['/demo','a',0,1,1,1,0,0,1]]}), /invalid dirs/);
  assert.throws(() => send('errors',{batch:0,rows:[['/outside','inaccessible']]}), /invalid errors/);
  assert.throws(() => send('files',{batch:true,rows:[valid]}), /numbered/);
  assert.throws(() => send('files',{batch:0,rows:[]}), /numbered/);
  send('files',{batch:0,rows:[valid,file('🌳\\ud800',1)]});
  send('dirs',{batch:1,rows:[dir('',2,0)]});
  send('complete',{batches:2,files:2,dirs:1,errors:0});
  assert.equal(index.run({op:'files'}).rows.length,2);
  db.close();
});

test('private SQL membership, exact paths and file activity on the returned page', async () => {
  const x = fixture();
  x.send('open',header);
  x.send('files',{batch:0, rows:[file('a_%/old',3),file('a_%/sub/z',9),file('a_%/sub/a',9),file('a_%0/newer',30)]});
  x.send('dirs',{batch:1, rows:[dir('',4,4),dir('/a_%',3,1),dir('/a_%/sub',2,0),dir('/a_%0',1,0),dir('/.venv',0,0)]});
  x.send('complete',{batches:2, files:4, dirs:5, errors:0});
  const rt = require('../lib/components').makeRuntime({
    disk: true, gen: x.index.current, exec: n => x.index.run(n)
  });
  const scoped = rt.files('/demo/a_%');
  assert.deepEqual(scoped.toIR(), rt.tree('/demo/a_%').toIR());
  assert.equal((await scoped.run()).rows.length, 3);
  assert.equal((await rt.files().run()).rows.length, 4);
  const folders = rt.dirs('/demo');
  assert.deepEqual(folders.where('depth', 2).toIR(), folders.where('depth','eq',2).toIR());
  assert.deepEqual(folders.where('depth','=',2).toIR(), folders.where('depth','eq',2).toIR());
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
