// Run from the ncdu repository root. Uses the app migrations in memory.
const assert = require('node:assert/strict')
const {open} = require(process.cwd() + '/ncdu-app/test/helpers/db')
const {buildIndex} = require(process.cwd() + '/ncdu-app/lib/index')
const db = open()
const insert = db.prepare(`INSERT INTO fs_entries
 (gen,path,name,parent,kind,size,alloc,mtime,nlink,link_key)
 VALUES (1,?,?,?,'file',?,?,0,?,?)`)
for (const [name, bytes, alloc, link] of [
  ['z',8192,8192,'1:9'], ['a',8192,8192,'1:9'],
  ['sparse',65536,4096,null]
]) insert.run('/demo/'+name,name,'/demo',bytes,alloc,link?2:1,link)
const sum = expr => db.prepare('SELECT '+expr+' AS n FROM fs_entries').get().n
const raw = sum('sum(size)')
const row = db.prepare(`WITH owned AS (
 SELECT * FROM fs_entries e WHERE link_key IS NULL OR NOT EXISTS (
 SELECT 1 FROM fs_entries f WHERE f.gen=e.gen AND f.link_key=e.link_key
 AND f.path < e.path COLLATE BINARY))
 SELECT sum(size) bytes,sum(alloc) alloc FROM owned`).get()
console.log({raw,...row})
assert.deepEqual([raw,row.bytes,row.alloc],[81920,73728,12288])
const dirs=buildIndex({base:'/demo',entries:[
 {path:'/demo/x/y',isDir:true,err:'EACCES'}
]}).dirs
console.log(dirs.map(d=>[d.path,d.scanned]))
db.close()
