'use strict';

// Only these constants enter SQL text. Every row is bound as JSON.
const tables = {
  files: ['fs_entries', 'path,name,parent,ext,kind,size,alloc,mtime,nlink'],
  dirs: ['fs_dirs', 'path,name,parent,depth,bytes,alloc,nfiles,ndirs,dup_bytes,scanned'],
  errors: ['fs_errors', 'path,err'],
};

function routes(sql, crypto) {
  function handle(ctx, req, route) {
    function check(ok, message) {
      if (!ok) ctx.fail('invalid_argument', message);
    }
    const claims = ctx.visitor.claims;
    const source = claims && claims.source;
    if (typeof source !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(source))
      ctx.fail('permission_denied', 'publisher source required');
    const body = route === 'progress' ? {} : JSON.parse(req.body);
    const id = route === 'scans' ? body.id : req.params.id;
    check(typeof id === 'string' && /^[a-f0-9]{32}$/.test(id), 'invalid scan id');

    function lookup() {
      return sql.one('SELECT u.*,g.state FROM uploads u JOIN fs_gen g ON g.gen=u.gen WHERE u.id=? AND u.source=?', id, source);
    }
    let u = lookup();
    if (route === 'scans') {
      if (body.source !== source) ctx.fail('permission_denied', 'wrong publisher source');
      check(body.v === 1, 'expected version 1');
      if (!u) {
        const gen = sql.one('SELECT coalesce(max(gen),0)+1 AS n FROM fs_gen').n;
        sql.run("INSERT INTO fs_gen(gen,root,provider,started,note) VALUES(?,'/demo','upload',?,'upload')", gen, ctx.now);
        sql.run('INSERT INTO uploads(id,gen,source) VALUES(?,?,?)', id, gen, source);
        u = lookup();
      }
      return u;
    }
    if (!u) ctx.fail('permission_denied', 'unknown upload for publisher');
    if (route === 'progress') return u;
    const gen = u.gen;
    if (route === 'complete') {
      check(body.batches === u.next && body.files === u.files && body.dirs === u.dirs &&
        body.errors === u.errors, 'manifest counts differ');
      const root = sql.one("SELECT * FROM fs_dirs WHERE gen=? AND path='/demo'", gen);
      check(root && root.nfiles === u.files && root.ndirs + 1 === u.dirs &&
        (!u.errors || root.scanned === 2), 'root totals differ');
      if (u.state !== 'complete')
        sql.run("UPDATE fs_gen SET state='complete',note='published',finished=? WHERE gen=?", ctx.now, gen);
      return lookup();
    }

    const batch = body.batch;
    check(Number.isSafeInteger(batch) && batch >= 0 && batch <= u.next, 'expected batch ' + u.next);
    const digest = crypto.createHash('sha256').update(route + '\n' + req.body).digest('hex');
    if (batch < u.next) {
      const receipt = sql.one('SELECT digest FROM upload_receipts WHERE gen=? AND batch=?', gen, batch);
      check(receipt && digest === receipt.digest, 'batch changed');
      return u;
    }
    check(u.state === 'running', 'upload already complete');
    check(Array.isArray(body.rows) && body.rows.length, 'expected rows');
    const rows = body.rows.map(row => {
      const p = row.path;
      check(typeof p === 'string' && (p === '/demo' || p.startsWith('/demo/')) &&
        !/[\0\ud800-\udfff]/u.test(p) && !p.slice(1).split('/').some(x => !x || x === '.' || x === '..'),
        'invalid virtual path');
      if (route === 'errors') {
        check(row.err === 'inaccessible', 'invalid error');
        return [p, row.err];
      }
      const at = p.lastIndexOf('/');
      const name = p.slice(at + 1), parent = at ? p.slice(0, at) : null;
      const unsigned = n => Number.isSafeInteger(n) && n >= 0;
      if (route === 'dirs') {
        check([row.bytes,row.alloc,row.nfiles,row.ndirs,row.dup_bytes].every(unsigned) &&
          (row.scanned === 1 || row.scanned === 2), 'invalid directory');
        return [p,name,parent,p.split('/').length-2,row.bytes,row.alloc,row.nfiles,row.ndirs,row.dup_bytes,row.scanned];
      }
      check(parent && [row.size,row.alloc,row.nlink].every(unsigned) && row.nlink > 0 &&
        Number.isSafeInteger(row.mtime), 'invalid file');
      const dot = name.lastIndexOf('.');
      return [p,name,parent,dot > 0 ? name.slice(dot+1).toLowerCase() : '', 'file',row.size,row.alloc,row.mtime,row.nlink];
    });
    const [table, columns] = tables[route];
    const values = columns.split(',').map((_, i) => "json_extract(value,'$[" + i + "]')");
    sql.run('INSERT INTO ' + table + '(gen,' + columns + ') SELECT ?,' + values.join(',') +
      ' FROM json_each(?)', gen, JSON.stringify(rows));
    sql.run('INSERT INTO upload_receipts(gen,batch,digest) VALUES(?,?,?)', gen,batch,digest);
    sql.run('UPDATE uploads SET next=next+1,' + route + '=' + route + '+? WHERE gen=?', rows.length,gen);
    sql.run('UPDATE fs_gen SET walked=walked+? WHERE gen=?',rows.length,gen);
    return lookup();
  }

  function endpoint(route) {
    return { level: 'interact', run(ctx, req) {
      return { status: 200, json: handle(ctx, req, route) };
    }};
  }
  const http = {
    'POST /api/scans': endpoint('scans'),
    'GET /api/scans/:id': endpoint('progress'),
    'POST /api/scans/:id/complete': endpoint('complete'),
  };
  for (const route of Object.keys(tables)) http['POST /api/scans/:id/' + route] = endpoint(route);
  return http;
}
module.exports = { routes };
