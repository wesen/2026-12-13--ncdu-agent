'use strict';

// Version 2. All SQL fragments are fixed at module load. The only bound
// inputs are the local generation and the original HTTP body.
const header = `SELECT json_extract(doc,'$.batch') AS batch,
  json_array_length(doc,'$.rows') AS n
  FROM (SELECT CASE WHEN json_valid(raw) THEN jsonb(raw) END AS doc FROM (SELECT ? AS raw))
  WHERE json_type(doc,'$.batch')='integer' AND json_type(doc,'$.rows')='array'`;

const pathCheck = p => `(${p}='/demo' OR substr(${p},1,6)='/demo/')
  AND instr(${p},char(0))=0 AND instr(${p},'//')=0
  AND substr(${p},-1)<>'/' AND instr(${p}||'/','/./')=0
  AND instr(${p}||'/','/../')=0`;
const nameCheck = `name NOT IN ('','.','..') AND instr(name,'/')=0 AND instr(name,char(0))=0`;

// Filtering a malformed tuple deliberately causes a count mismatch. The
// handler must fail the whole turn before any receipt can be recorded.
function insert(table, fields, projection, condition) {
  const columns = fields.split(',');
  const select = columns.map((k,i) => "json_extract(value,'$[" + i + "]') AS " + k);
  const checks = columns.map((k,i) => {
    const type = "json_type(value,'$[" + i + "]')";
    if (k === 'parent' && table === 'fs_dirs') return type + " IN ('null','text')";
    if (['parent','name','ext','path','err'].includes(k)) return type + "='text'";
    const min = k === 'mtime' ? Number.MIN_SAFE_INTEGER : k === 'nlink' ? 1 : 0;
    return type + "='integer' AND " + k + " BETWEEN " + min + " AND " + Number.MAX_SAFE_INTEGER;
  });
  return `INSERT INTO ${table}(gen,${projection ? 'path,' : ''}${fields}${table === 'fs_entries' ? ',kind' : ''})
    SELECT ?,${projection ? projection + ',' : ''}${fields}${table === 'fs_entries' ? ",'file'" : ''}
    FROM (SELECT value,${select.join(',')} FROM jsonb_each(?,'$.rows')
      WHERE type='array' AND json_array_length(value)=${columns.length})
    WHERE ${checks.join(' AND ')} AND ${condition}`;
}
const inserts = {
  files: insert('fs_entries','parent,name,ext,size,alloc,mtime,nlink',
    "parent||'/'||name", `${pathCheck('parent')} AND ${nameCheck}
    AND instr(ext,char(0))=0 AND instr(ext,'/')=0 AND instr(ext,'.')=0`),
  dirs: insert('fs_dirs','parent,name,depth,bytes,alloc,nfiles,ndirs,dup_bytes,scanned',
    "CASE WHEN parent IS NULL THEN '/demo' ELSE parent||'/'||name END",
    `scanned IN (1,2) AND ((parent IS NULL AND name='demo' AND depth=0)
     OR (parent IS NOT NULL AND ${pathCheck('parent')} AND ${nameCheck}
         AND depth=length(parent)-length(replace(parent,'/',''))))`),
  errors: insert('fs_errors','path,err',null,`${pathCheck('path')} AND err='inaccessible'`),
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
    const body = route === 'scans' || route === 'complete' ? JSON.parse(req.body) : null;
    const id = route === 'scans' ? body.id : req.params.id;
    check(typeof id === 'string' && /^[a-f0-9]{32}$/.test(id), 'invalid scan id');

    function lookup() {
      return sql.one('SELECT u.*,g.state FROM uploads u JOIN fs_gen g ON g.gen=u.gen WHERE u.id=? AND u.source=?', id, source);
    }
    let u = lookup();
    if (route === 'scans') {
      if (body.source !== source) ctx.fail('permission_denied', 'wrong publisher source');
      check(body.v === 2, 'expected version 2');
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

    // Go emits non-BMP characters directly. Never let SQLite decode an
    // isolated UTF-16 surrogate. Skip escaped backslashes in literal names.
    if (req.body.includes('\\u'))
      check(!/\\u[dD][89a-fA-F]/.test(req.body.replace(/\\\\/g, '')), 'use literal UTF-8');
    const meta = sql.one(header, req.body);
    check(meta && meta.n > 0, 'expected a numbered batch of rows');
    const batch = meta.batch;
    check(Number.isSafeInteger(batch) && batch >= 0 && batch <= u.next, 'expected batch ' + u.next);
    const digest = crypto.createHash('sha256').update(route + '\n' + req.body).digest('hex');
    if (batch < u.next) {
      const receipt = sql.one('SELECT digest FROM upload_receipts WHERE gen=? AND batch=?', gen, batch);
      check(receipt && digest === receipt.digest, 'batch changed');
      return u;
    }
    check(u.state === 'running', 'upload already complete');
    const result = sql.run(inserts[route], gen, req.body);
    check(result.changes === meta.n, 'invalid ' + route + ' row');
    sql.run('INSERT INTO upload_receipts(gen,batch,digest) VALUES(?,?,?)', gen,batch,digest);
    sql.run('UPDATE uploads SET next=next+1,' + route + '=' + route + '+? WHERE gen=?', meta.n,gen);
    sql.run('UPDATE fs_gen SET walked=walked+? WHERE gen=?',meta.n,gen);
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
  for (const route of Object.keys(inserts)) http['POST /api/scans/:id/' + route] = endpoint(route);
  return http;
}
module.exports = { routes };
