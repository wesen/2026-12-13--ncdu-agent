// fake.js — the deterministic fixture: a spec in, a list of filesystem entries out.
// No I/O, no clock, no Math.random(). The same spec must produce byte-identical output
// in goja, node and the browser, so the tests can assert on real numbers.
(function (root, factory) {
  var api = factory(typeof module !== 'undefined' && module.exports ? require('./pure.js') : (root.NCDU || {}).pure);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).fake = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (pure) {
  'use strict';

  var BLOCK = 4096;

  var KIND_BY_EXT = {
    png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp',
    mp4: 'mp4', mkv: 'mkv', mov: 'mp4', webm: 'webm',
    zip: 'zip', jar: 'zip', gz: 'gzip', tgz: 'gzip', xz: 'xz', zst: 'zstd',
    pdf: 'pdf', iso: 'iso', img: 'diskimg', dmg: 'diskimg',
    js: 'text', mjs: 'text', ts: 'text', json: 'text', md: 'text', txt: 'text',
    go: 'text', css: 'text', html: 'text', yml: 'text', yaml: 'text', toml: 'text',
    eln: 'text', lock: 'text', log: 'text',
    sqlite: 'sqlite', db: 'sqlite', git: 'git', so: 'elf', bin: 'binary',
  };

  function extOf(name) {
    var i = name.lastIndexOf('.');
    return i <= 0 ? '' : name.slice(i + 1).toLowerCase();
  }

  function roundBlock(n) { return Math.max(BLOCK, Math.ceil(n / BLOCK) * BLOCK); }

  // A file kind's generator: a name stem and a size distribution (log2 space).
  var KINDS = {
    text: { stem: 'note', size: [9, 1.0], ext: ['txt', 'md', 'json', 'js'] },
    code: { stem: 'mod', size: [10.2, 1.3], ext: ['js', 'ts', 'go'] },
    mp4: { stem: 'clip', size: [28.4, 1.1], ext: ['mp4'] },
    mkv: { stem: 'capture', size: [30.1, 0.8], ext: ['mkv'] },
    png: { stem: 'shot', size: [19.0, 1.2], ext: ['png'] },
    jpeg: { stem: 'photo', size: [21.2, 0.9], ext: ['jpg'] },
    zip: { stem: 'archive', size: [25.0, 1.0], ext: ['zip'] },
    gzip: { stem: 'dump', size: [24.0, 0.9], ext: ['gz'] },
    pdf: { stem: 'paper', size: [22.4, 0.7], ext: ['pdf'] },
    iso: { stem: 'image', size: [32.0, 0.4], ext: ['iso'] },
    sqlite: { stem: 'cache', size: [24.0, 1.1], ext: ['sqlite'] },
    binary: { stem: 'blob', size: [20.0, 1.4], ext: ['bin'] },
  };

  var DEFAULT_SPEC = {
    seed: 42,
    base: '/home/manuel',
    epoch: 1765200000,
    roots: [
      { path: 'code', dirs: 60, filesPerDir: [2, 14], mix: ['code', 'code', 'text', 'binary'] },
      { path: 'Videos', dirs: 6, filesPerDir: [2, 10], mix: ['mp4', 'mkv', 'mp4'] },
      { path: 'Downloads', dirs: 2, filesPerDir: [8, 30], mix: ['zip', 'gzip', 'pdf', 'jpeg', 'iso'] },
      { path: '.cache', dirs: 40, filesPerDir: [4, 20], mix: ['binary', 'sqlite', 'binary'] },
      { path: 'Documents', dirs: 12, filesPerDir: [1, 8], mix: ['pdf', 'text'] },
    ],
    // anomalies name a path that the generator is asked to produce; see resolveAnomalies
    anomalies: [
      { at: 'Videos/clip-000.mp4', kind: 'mp4', patch: { truncated: true, size: 2.4 * 1024 * 1024 * 1024 } },
      { at: 'Downloads/archive-000.zip', kind: 'zip', patch: { truncated: true } },
      { at: 'Downloads/dump-000.gz', kind: 'gzip', patch: { badTrailer: true } },
      { at: 'Downloads/photo-000.jpg', kind: 'jpeg', patch: { truncated: true } },
      { at: 'Documents/paper-000.pdf', kind: 'pdf', patch: { noEof: true } },
      { at: 'Downloads/image-000.iso', kind: 'iso', patch: { size: 0 } },
      { at: 'code/mod-000.js', kind: 'text', patch: { extMismatch: 'zip' } },
    ],
    hardlinks: 3,
    sparse: [{ at: 'Downloads/disk-000.img', size: 40 * 1024 * 1024 * 1024, alloc: 512 * 1024 * 1024 }],
    dirErrors: [{ at: 'code/private' }],
    symlinks: [{ at: 'code/loop', target: '/home/manuel/code' }],
  };

  function withDefaults(spec) {
    var s = JSON.parse(JSON.stringify(DEFAULT_SPEC));
    var given = spec || {};
    Object.keys(given).forEach(function (k) {
      if (k === 'roots' || k === 'anomalies' || k === 'sparse' || k === 'dirErrors' || k === 'symlinks') s[k] = given[k];
      else s[k] = given[k];
    });
    return s;
  }

  function generate(input) {
    var spec = withDefaults(input);
    var r = pure.rng(spec.seed);
    var z = pure.normal(r);
    var entries = [];
    var ino = 1000;
    var dirsMade = {};

    function addDir(path) {
      if (dirsMade[path]) return;
      dirsMade[path] = true;
    }

    function mtime() {
      // pareto-ish: most files recent, a long tail of old ones
      var u = r();
      var days = Math.floor(30 / Math.pow(1 - u * 0.999, 0.6));
      if (!isFinite(days) || days > 3000) days = 3000;
      return spec.epoch - days * 86400 - Math.floor(r() * 86400);
    }

    function mkEntry(parent, name, kindName, opts) {
      var k = KINDS[kindName] || KINDS.binary;
      var ext = opts && opts.ext != null ? opts.ext : pure.pick(r, k.ext);
      var mu = k.size[0] + ((opts && opts.sizeShift) || 0);
      var raw = Math.pow(2, mu + k.size[1] * z());
      var size = Math.max(0, Math.floor(raw));
      var path = parent + '/' + name + (ext ? '.' + ext : '');
      var e = {
        path: path,
        name: name + (ext ? '.' + ext : ''),
        parent: parent,
        ext: ext,
        kind: KIND_BY_EXT[ext] || 'binary',
        size: size,
        alloc: size === 0 ? 0 : roundBlock(size),
        mtime: mtime(),
        mode: 0o644,
        dev: 1,
        ino: ino++,
        nlink: 1,
        linkKey: null,
        err: null,
        genOwner: null,
      };
      entries.push(e);
      return e;
    }

    spec.roots.forEach(function (root) {
      var rootPath = spec.base + '/' + root.path;
      addDir(rootPath);
      var nDirs = root.dirs || 1;
      for (var d = 0; d < nDirs; d++) {
        var dirPath = rootPath + '/d' + pure.pad(d, 3);
        addDir(dirPath);
        var n = pure.int(r, root.filesPerDir[0], root.filesPerDir[1]);
        for (var f = 0; f < n; f++) {
          var kindName = pure.pick(r, root.mix);
          mkEntry(dirPath, (KINDS[kindName] || KINDS.binary).stem + '-' + pure.pad(f, 3), kindName);
        }
      }
    });

    // anomalies: create the file if the generator did not, then patch it
    var anomalies = [];
    (spec.anomalies || []).forEach(function (a) {
      var path = spec.base + '/' + a.at;
      var parent = path.slice(0, path.lastIndexOf('/'));
      var name = path.slice(path.lastIndexOf('/') + 1);
      var dot = name.lastIndexOf('.');
      var stem = dot > 0 ? name.slice(0, dot) : name;
      var ext = dot > 0 ? name.slice(dot + 1) : '';
      var e = entries.filter(function (x) { return x.path === path; })[0];
      if (!e) {
        addDir(parent);
        e = mkEntry(parent, stem, (KINDS[KIND_BY_EXT[ext]] ? KIND_BY_EXT[ext] : 'binary'), { ext: ext });
      }
      e.kind = a.kind || e.kind;
      if (a.patch) Object.keys(a.patch).forEach(function (k) { if (k !== 'truncated' && k !== 'badTrailer' && k !== 'noEof' && k !== 'extMismatch') e[k] = Math.round(a.patch[k]); });
      e.alloc = e.size === 0 ? 0 : roundBlock(e.size);
      anomalies.push({ path: path, kind: a.kind, patch: a.patch || {} });
    });

    // sparse files: apparent >> allocated
    (spec.sparse || []).forEach(function (s) {
      var path = spec.base + '/' + s.at;
      var parent = path.slice(0, path.lastIndexOf('/'));
      var name = path.slice(path.lastIndexOf('/') + 1);
      var dot = name.lastIndexOf('.');
      addDir(parent);
      var e = entries.filter(function (x) { return x.path === path; })[0];
      if (!e) e = mkEntry(parent, dot > 0 ? name.slice(0, dot) : name, 'binary', { ext: dot > 0 ? name.slice(dot + 1) : '' });
      e.size = s.size;
      e.alloc = s.alloc == null ? roundBlock(s.size) : s.alloc;
      e.sparse = true;
    });

    // directories we could not read: recorded as entries with err, so they are visible
    (spec.dirErrors || []).forEach(function (d) {
      var path = spec.base + '/' + d.at;
      var parent = path.slice(0, path.lastIndexOf('/'));
      addDir(parent);
      entries.push({ path: path, name: path.slice(path.lastIndexOf('/') + 1), parent: parent, ext: '', kind: 'dir',
        size: 0, alloc: 0, mtime: spec.epoch - 86400, mode: 0o700, dev: 1, ino: ino++, nlink: 1, linkKey: null,
        err: d.err || 'EACCES', isDir: true, genOwner: null });
    });

    // symlinks (never followed by default)
    (spec.symlinks || []).forEach(function (s) {
      var path = spec.base + '/' + s.at;
      var parent = path.slice(0, path.lastIndexOf('/'));
      addDir(parent);
      entries.push({ path: path, name: path.slice(path.lastIndexOf('/') + 1), parent: parent, ext: '',
        kind: 'symlink', size: s.target.length, alloc: 0, mtime: spec.epoch - 7200, mode: 0o777, dev: 1,
        ino: ino++, nlink: 1, linkKey: null, err: null, target: s.target, genOwner: null });
    });

    // hardlinks: pair the first N code files with a second name, sharing dev:ino
    var candidates = entries.filter(function (e) { return !e.isDir && e.kind === 'text' && e.size > 0; });
    var nLinks = Math.min(spec.hardlinks || 0, Math.floor(candidates.length / 2));
    for (var h = 0; h < nLinks; h++) {
      var src = candidates[h * 2];
      var dst = candidates[h * 2 + 1];
      if (!src || !dst) break;
      dst.dev = src.dev; dst.ino = src.ino;
      src.nlink = 2; dst.nlink = 2;
      src.linkKey = dst.linkKey = src.dev + ':' + src.ino;
      dst.size = src.size; dst.alloc = src.alloc; dst.kind = src.kind; dst.ext = src.ext;
    }

    entries.sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; });
    return { spec: spec, base: spec.base, entries: entries, anomalies: anomalies, dirs: Object.keys(dirsMade).sort() };
  }

  return { generate: generate, DEFAULT_SPEC: DEFAULT_SPEC, KIND_BY_EXT: KIND_BY_EXT, extOf: extOf, roundBlock: roundBlock, withDefaults: withDefaults };
});
