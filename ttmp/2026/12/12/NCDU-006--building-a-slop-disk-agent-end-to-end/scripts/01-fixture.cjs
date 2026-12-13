// Run with node from the root of the ncdu repository.
const assert = require('node:assert/strict')
const local = p => require(process.cwd() + '/ncdu-app/' + p)
const { open, sqlApi } = local('test/helpers/db')
const { scanner } = local('lib/disk')
const { makeRuntime } = local('lib/components')
const { actions } = local('lib/workbench')
const spec = local('lib/spec')

const dir = name => ({ kind: 'dir', name })
const file = (name, size, alloc, mtime, linkKey = '') => ({
  kind: 'file', name, size, alloc, mtime, linkKey,
  nlink: linkKey ? 2 : 1, err: ''
})
const core = file('core.bin', 65536, 4096, 1700000000, '1:7')
const tree = {
  '.': [dir('a'), dir('b'), dir('c'), dir('unreadable')],
  'a': [dir('node_modules')],
  'b': [dir('.venv')],
  'c': [dir('node_modules')],
  'a/node_modules': [core, file('index.js', 80, 4096, 1700000001)],
  'b/.venv': [core, file('python', 20000, 20480, 1700000002)],
  'c/node_modules': []
}

async function main() {
  const db = open()
  const sql = sqlApi(db)
  let pending
  const alarm = { at(at, name, data) { pending = data } }
  const host = { async walk(path) {
    if (path === 'unreadable')
      throw Error('hostfs: cannot enumerate directory')
    return { entries: tree[path], next: '' }
  } }
  const index = scanner(sql, alarm, host, { sleep: async () => {} })
  const ctx = { now: 1, fail(code, message) { throw Error(message) } }
  index.start(ctx)
  await index.step(ctx, pending)
  const { alloc, nfiles, scanned } = index.status().totals
  assert.deepEqual([alloc, nfiles, scanned], [28672, 4, 2])

  const { dirs, files } = makeRuntime({ disk: true })
  const q = dirs('/demo').where('name', 'in', ['node_modules', '.venv'])
    .orderBy('alloc', 'desc').limit(2).withActivity()
  const ir = q.toIR()
  const columns = ['path', 'alloc', 'nfiles', 'newestFileMtime', 'newestFilePath']
  const tile = { v: 1, title: 'Dependencies', blocks: [
    { kind: 'table', columns, bind: { q: ir } }
  ] }
  const checked = spec.validate(tile, { disk: true })
  assert.equal(checked.ok, true, JSON.stringify(checked.issues))

  const api = actions(sql, null, index.current, index.run,
                      index.validate, 'admin', 'admin')
  const batch = api['q.runMany'].run(ctx, {
    binds: [{ id: 'b0:0', ir: checked.spec.blocks[0].bind.q }]
  })
  const x = batch.results[0]
  assert.equal(x.error, undefined, x.message)
  const rows = x.rows.map(r =>
    Object.fromEntries(columns.map(k => [k, r[k]])))
  assert.equal(x.total, 3)
  assert.equal(x.explain.partial, true)
  assert.deepEqual(rows.map(r => [r.path, r.alloc, r.nfiles]), [
    ['/demo/b/.venv', 20480, 2], ['/demo/a/node_modules', 8192, 2]
  ])
  const sum = index.run(files().toIR()).rows.reduce((n, r) => n + r.alloc, 0)
  assert.equal(sum, 32768)
  console.log(JSON.stringify({ ir, total: x.total, gen: x.explain.gen,
    partial: x.explain.partial, rows, sum, alloc }, null, 2))
  db.close()
}
main().catch(e => { console.error(e); process.exitCode = 1 })
