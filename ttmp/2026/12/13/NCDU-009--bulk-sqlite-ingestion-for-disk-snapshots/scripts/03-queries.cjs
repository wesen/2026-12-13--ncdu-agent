// Usage: node 03-queries.cjs PRIVATE_ARCHIVE. Aggregate output only.
const compare = require('./02-layout.cjs');
const path = require('node:path');
const assert = require('node:assert/strict');
const reference = new Map();
const now = process.hrtime.bigint;

function workload(files) {
  const children = new Map(), subtrees = new Map();
  for (const {parent} of files) {
    children.set(parent, (children.get(parent)||0)+1);
    for (let p=parent; p!=='/'; p=path.dirname(p)) {
      subtrees.set(p, (subtrees.get(p)||0)+1);
    }
  }
  const [parent, fanout] = [...children].sort((a,b)=>b[1]-a[1])[0];
  // One percent represents a selective range versus the full root.
  const distance = n => Math.abs(n-files.length/100);
  const [tree, count] = [...subtrees].sort((a,b)=>distance(a[1])-distance(b[1]))[0];
  console.log({fanout,count,rows:files.length});
  return {parent,tree};
}

let selection;
function visit(db, files, compact, clustered) {
  selection ||= workload(files);
  if (process.argv[3]==='analyze') db.exec('ANALYZE');
  const {parent, tree} = selection;
  const file = files[Math.floor(files.length/2)];
  console.log({compact,clustered,version:db.prepare('select sqlite_version() as v').get().v});
  function run(label,sql,args=[],variant='default') {
    const stmt = db.prepare(sql);
    const plan = db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(r=>r.detail);
    const output = stmt.all(...args);
    if (!reference.has(label)) reference.set(label,JSON.stringify(output));
    assert.ok(JSON.stringify(output)===reference.get(label),'unequal projection');
    // Group fast reads into at least one millisecond of work. Use a
    // median of nine windows so up to four outlying windows cannot dominate.
    const elapsed = [];
    for(let i=0;i<9;i++){
      let n=0;
      const begin=now();
      do { stmt.all(...args); n++; } while (now()-begin<1000000n);
      elapsed.push(Number(now()-begin)/1000/n);
    }
    elapsed.sort((a,b)=>a-b);
    console.log(label,variant, 'rows',output.length, 'median us', elapsed[4].toFixed(2),plan.join(' | '));
  }
  const from = compact ? 'parents p JOIN files f ON f.gen=p.gen AND f.dir_id=p.id' : 'fs_entries f';
  const full = compact ? "p.path||'/'||f.name" : 'f.path';
  const cols = full+' AS fullpath, f.size, f.alloc, f.mtime';
  const prefix = 'SELECT '+cols+' FROM '+from+' WHERE f.gen=1 AND ';
  run('point',prefix+(compact?'p.path=? AND f.name=?':'f.path=?'),
    compact?[file.parent,file.name]:[file.path]);
  run('children',prefix+(compact?'p.path=?':'f.parent=?')+' ORDER BY f.name',[parent]);
  const table = compact?'files':'fs_entries';
  // Use a stable tie break across all layouts.
  run('largest',prefix+'1 ORDER BY f.size DESC,fullpath LIMIT 10');
  if (compact) run('largest','SELECT '+cols+
    ' FROM files f CROSS JOIN parents p WHERE f.gen=1 AND f.gen=p.gen AND f.dir_id=p.id ORDER BY f.size DESC,fullpath LIMIT 10',[],'file-first');
  if (compact) run('largest',`SELECT
    (SELECT p.path FROM parents p WHERE p.id=f.dir_id AND p.gen=f.gen)||'/'||f.name AS fullpath,
    f.size,f.alloc,f.mtime FROM files f WHERE f.gen=1
    ORDER BY f.size DESC,fullpath LIMIT 10`,[],'scalar');
  run('by-ext','SELECT ext, count(*) AS n, sum(size) AS bytes FROM '+table+' WHERE gen=1 GROUP BY ext ORDER BY ext');
  for (const [label,p] of [['selective',tree],['root','/demo']]) {
    const where = compact ? '(p.path=? OR (p.path>=? AND p.path<?))' : 'f.path>=? AND f.path<?';
    const args = compact ? [p,p+'/',p+'0'] : [p+'/',p+'0'];
    run(label,'SELECT count(*) AS n, sum(f.alloc) AS total FROM '+from+' WHERE f.gen=1 AND '+where,args);
    if (compact) {
      const keyed = 'SELECT count(*) AS n, sum(f.alloc) AS total FROM parents p CROSS JOIN files f WHERE p.gen=1 AND f.gen=p.gen AND f.dir_id=p.id AND '+where;
      run(label,keyed,args,'parent-first');
      // These two disjoint parent sets cover direct children and deeper rows.
      const ranges = `SELECT count(*) AS n, sum(f.alloc) AS total FROM (
        SELECT id FROM parents WHERE gen=1 AND path=?
        UNION ALL
        SELECT id FROM parents WHERE gen=1 AND path>=? AND path<?
      ) AS d CROSS JOIN files f WHERE f.gen=1 AND f.dir_id=d.id`;
      run(label,ranges,args,'two-ranges');
    }
  }
}
compare(visit).catch(e=>{console.error(e.code || 'benchmark failed'); process.exitCode=1;});
