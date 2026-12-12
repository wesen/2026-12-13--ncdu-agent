'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { generate } = require('../lib/fake.js');
const { buildIndex } = require('../lib/index.js');

// A tiny hand-computed tree, so the assertions are arithmetic, not vibes.
function tiny() {
  return generate({
    seed: 7, base: '/x', epoch: 1000000,
    roots: [],
    anomalies: [], sparse: [], dirErrors: [], symlinks: [], hardlinks: 0,
  });
}

// Build a fixture by hand: we bypass the generator's distributions for the math tests.
function hand(entries, extra = {}) {
  return { base: '/x', entries, dirs: [], anomalies: [], ...extra };
}

const f = (path, size, alloc, o = {}) => ({ path, name: path.split('/').pop(), parent: path.slice(0, path.lastIndexOf('/')),
  ext: (path.split('.').pop() || ''), kind: 'text', size, alloc, mtime: 1, mode: 0o644, dev: 1, ino: o.ino || 1,
  nlink: o.nlink || 1, linkKey: o.linkKey || null, err: o.err || null, isDir: !!o.isDir });

test('a plain file adds apparent and allocated bytes to its directory', () => {
  const idx = buildIndex(hand([f('/x/a.bin', 1000, 4096), f('/x/b.bin', 2000, 4096)]));
  assert.equal(idx.dirsByPath['/x'].bytes, 3000);
  assert.equal(idx.dirsByPath['/x'].alloc, 8192);
  assert.equal(idx.dirsByPath['/x'].nfiles, 2);
});

test('hardlinks are counted once, and the second link is recorded as dup_bytes', () => {
  const a = f('/x/a/big.bin', 5000, 8192, { ino: 9, nlink: 2, linkKey: '1:9' });
  const b = f('/x/c/big-again.bin', 5000, 8192, { ino: 9, nlink: 2, linkKey: '1:9' });
  const idx = buildIndex(hand([a, b]));
  assert.equal(idx.dirsByPath['/x/a'].bytes, 5000, 'owner keeps the bytes');
  assert.equal(idx.dirsByPath['/x/c'].bytes, 0, 'second link contributes none');
  assert.equal(idx.dirsByPath['/x/c'].dupBytes, 8192);
  assert.equal(idx.dirsByPath['/x'].bytes, 5000, 'the parent counts the bytes once');
  assert.equal(idx.dirsByPath['/x'].dupBytes, 8192, 'and reports what deleting it would free');
  assert.equal(idx.dirsByPath['/x'].nfiles, 2, 'but both are files');
});

test('a sparse file keeps apparent >> allocated', () => {
  const e = f('/x/img.disk', 40 * 1024 * 1024 * 1024, 512 * 1024 * 1024);
  const idx = buildIndex(hand([e]));
  assert.equal(idx.dirsByPath['/x'].bytes, 40 * 1024 * 1024 * 1024);
  assert.equal(idx.dirsByPath['/x'].alloc, 512 * 1024 * 1024);
});

test('an unreadable directory is a row with err and scanned=2, and marks ancestors partial', () => {
  const idx = buildIndex(hand([f('/x/ok/a.bin', 100, 4096), f('/x/private', 0, 0, { isDir: true, err: 'EACCES' })]));
  assert.equal(idx.dirsByPath['/x/private'].err, 'EACCES');
  assert.equal(idx.dirsByPath['/x/private'].scanned, 2);
  assert.equal(idx.dirsByPath['/x'].scanned, 2, 'the ancestor cannot claim to be complete');
  assert.equal(idx.stats.errors, 1);
});

test('nested directories roll up bottom-up', () => {
  const idx = buildIndex(hand([f('/x/a/b/c/deep.bin', 10, 4096)]));
  for (const p of ['/x/a/b/c', '/x/a/b', '/x/a', '/x']) {
    assert.equal(idx.dirsByPath[p].bytes, 10, p + ' sees the file');
  }
  assert.equal(idx.dirsByPath['/x/a'].ndirs, 1);
  assert.equal(idx.dirsByPath['/x'].ndirs, 1, 'one child directory: a');
});

test('the fixture is deterministic: the same seed is byte-identical', () => {
  const a = generate({ seed: 42 });
  const b = generate({ seed: 42 });
  assert.equal(JSON.stringify(a.entries), JSON.stringify(b.entries));
  const c = generate({ seed: 43 });
  assert.notEqual(JSON.stringify(a.entries), JSON.stringify(c.entries));
});

test('the fixture is plausible: thousands of files, real size spread, the declared anomalies', () => {
  const g = generate({ seed: 42 });
  const idx = buildIndex(g);
  assert.ok(idx.stats.nfiles > 500, 'nfiles ' + idx.stats.nfiles);
  assert.ok(idx.stats.bytes > 1e9, 'bytes ' + idx.stats.bytes);
  assert.ok(idx.stats.alloc > idx.stats.bytes * 0.2, 'allocated is in the same order');
  assert.equal(idx.stats.errors, 1, 'the one EACCES directory');
  assert.ok(idx.dirsByPath['/home/manuel/code'].nfiles > 100);
  // the sparse image is present and conspicuous
  const disk = idx.entries.find((e) => e.path === '/home/manuel/Downloads/disk-000.img');
  assert.ok(disk, 'sparse file exists');
  assert.equal(disk.size, 40 * 1024 * 1024 * 1024);
  assert.equal(disk.alloc, 512 * 1024 * 1024);
  // hardlinks: exactly `spec.hardlinks` pairs, and each pair shares dev:ino
  const linked = idx.entries.filter((e) => e.linkKey);
  assert.equal(linked.length, 6);
  assert.equal(new Set(linked.map((e) => e.linkKey)).size, 3);
  assert.equal(linked.filter((e) => e.dup).length, 3);
  // anomalies resolved to real paths
  assert.equal(g.anomalies.length, 7);
  for (const a of g.anomalies) assert.ok(idx.entries.some((e) => e.path === a.path), a.path + ' exists');
});

test('the fixture total equals the sum of the top-level roots', () => {
  const idx = buildIndex(generate({ seed: 11 }));
  const roots = idx.dirs.filter((d) => d.parent === '/home/manuel');
  const sum = roots.reduce((s, d) => s + d.bytes, 0);
  assert.equal(sum, idx.dirsByPath['/home/manuel'].bytes);
});
