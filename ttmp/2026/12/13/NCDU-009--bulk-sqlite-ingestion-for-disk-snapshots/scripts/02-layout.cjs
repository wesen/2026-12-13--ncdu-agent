// node 02-layout.cjs <private version 1 archive>. No names are printed.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../../../..');

function layout(files, compact, clustered, visit) {
  const db = new DatabaseSync(':memory:');
  const ids = new Map();
  for (const f of files) if (!ids.has(f.parent)) ids.set(f.parent, ids.size + 1);
  if (!compact) {
    db.exec(fs.readFileSync(path.join(root, 'ncdu-app/sql/001_index.sql'), 'utf8'));
  } else {
    db.exec(`CREATE TABLE parents (id INTEGER PRIMARY KEY, gen INTEGER, path TEXT, UNIQUE(gen,path));
      CREATE TABLE files(gen INTEGER, dir_id INTEGER, name TEXT, ext TEXT, size INTEGER,
        alloc INTEGER, mtime INTEGER, nlink INTEGER, PRIMARY KEY(gen,dir_id,name))
        ${clustered ? 'WITHOUT ROWID' : ''};
      CREATE INDEX by_size ON files(gen,size DESC);
      CREATE INDEX by_ext ON files(gen,ext);`);
  }
  const ins = db.prepare(compact ? 'INSERT INTO files VALUES(1,?,?,?,?,?,?,?)' :
    "INSERT INTO fs_entries(gen,path,name,parent,ext,kind,size,alloc,mtime,nlink) VALUES(1,?,?,?,?,'file',?,?,?,?)");
  db.exec('BEGIN');
  if (compact) {
    const add = db.prepare('INSERT INTO parents VALUES(?,1,?)');
    for (const [p,id] of ids) add.run(id,p);
  }
  for (const f of files) {
    const suffix = [f.ext,f.size,f.alloc,f.mtime,f.nlink];
    if (compact) ins.run(ids.get(f.parent),f.name,...suffix);
    else ins.run(f.path,f.name,f.parent,...suffix);
  }
  db.exec('COMMIT');
  if (compact) {
    const joined = db.prepare("SELECT p.path||'/'||f.name AS path FROM files f JOIN parents p ON f.dir_id=p.id AND f.gen=p.gen");
    const paths = new Set(files.map(f=>f.path));
    for (const f of joined.iterate()) assert.ok(paths.delete(f.path));
    assert.equal(paths.size,0);
  }
  const sizes = db.prepare("SELECT name, sum(pgsize) AS bytes FROM dbstat WHERE name<>'sqlite_schema' GROUP BY name").all()
    .filter(r=>compact || r.name.includes('fs_entries'));
  if (visit) visit(db, files, compact, clustered);
  else console.log({compact,clustered,rows:files.length,parents:ids.size,bytes:sizes.reduce((n,r)=>n+r.bytes,0),sizes});
  db.close();
}

async function main(visit){
  const files = [];
  let batches = 0;
  const input = fs.createReadStream(process.argv[2]);
  for await (const line of readline.createInterface({input})) {
    const {route,body} = JSON.parse(line);
    if (route!=='files') continue;
    for (const row of body.rows) {
      const name = path.basename(row.path), dot = name.lastIndexOf('.');
      files.push({...row,name,parent:path.dirname(row.path),ext:dot>0 ? name.slice(dot+1).toLowerCase() : ''});
    }
    if (++batches===43) break;
  }
  input.destroy();
  assert.equal(batches,43);
  layout(files,false,false,visit);
  layout(files,true,false,visit);
  layout(files,true,true,visit);
}
module.exports = main;
if (require.main === module) main().catch(e=>{console.error(e.code || 'layout failed');process.exitCode=1;});
