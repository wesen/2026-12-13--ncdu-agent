---
Title: 'Design 03: does expanding hostfs work? the real-disk provider, end to end'
Ticket: NCDU-001
Status: active
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Answer and design for the one platform change ncdu-agent needs: a scoped hostfs module. Verifies the grant mechanics against the source, argues for a walk-batch API instead of a Node-fs mirror, specifies the config, confinement, limits and tests, and lists what the change cannot fix."
LastUpdated: 2026-12-12T22:05:00-05:00
WhatFor: "Deciding to write the module, and giving whoever writes it a specification with the platform's own constraints already resolved."
WhenToUse: "Before implementing real-disk support; read with reference/03 §1."
---

# Does expanding hostfs work?

**Yes.** The grant machinery already supports it, one Go file is enough, and the app-side
change is confined to the provider function. Two things must be decided before writing
it, and both are in this document: the module's API shape (a walk that returns batches,
not a mirror of Node's `fs`), and where the confinement check happens.

The rest of this document is the reasoning and the specification.

---

## 1. What "expanding hostfs" has to cover

The app already specifies the provider contract (guide 01 §3.2). A real provider must
produce, for every path under a root:

| Row field | Source | Why the app needs it |
|---|---|---|
| `path`, `name`, `parent` | the walk | the tree, breadcrumbs, SQL keys |
| `kind`, `ext` | magic sniff of the first 4 KiB + extension | format filters, mismatch findings |
| `size` (apparent) | `lstat.st_size` | the number people mean by "big" |
| `alloc` (allocated) | `st_blocks * 512` | the number that costs disk; makes sparse files visible |
| `mtime` | `lstat` | "cold storage" queries |
| `dev`, `ino`, `nlink` | `lstat` | hardlink identity; loop detection |
| `err` | `EACCES`, `ELOOP`, `ENOENT` | unreadable directories must be rows, not zeros |
| bytes (later, on `verify`) | `pread` of a range | magic, truncation, hashes |

Everything except the last row is a `lstat` of a directory entry. That is the whole job:
enumerate, `lstat`, sniff a header, return.

## 2. Does the platform let a module do that?

### 2.1 The module class already exists

`pkg/actor/catalog.go:27-33` defines four classes. `ClassScoped` is documented as
*"reaches outside the store through a slop backend that checks every call. Needs a
grant."* `catalogModule` (`pkg/actor/modules.go`, the default branch) implements exactly
that:

```go
g, granted := a.m.grant(a.run.App, mod.Name)
if !mod.Class.Default() {
    if mod.Class == ClassTrusted && !slices.Contains(a.run.Manifest.Slop.Modules, mod.Name) {
        return goja.Null()
    }
    if !granted || !g.Current {
        return goja.Null()          // use('hostfs') is null without a current grant
    }
}
cfg, err := mod.DecodeConfig(g.Config)   // strict: DisallowUnknownFields + exactKeys + Validate()
```

So a `hostfs` module needs no new concept: `use('hostfs')` resolves to `null` unless the
app holds a **current** grant, and the grant's configuration is decoded into the module's
own `HostFSConfig` with unknown fields rejected (`catalog.go:90-140`).

### 2.2 The risky part: nothing uses `ClassScoped` yet

`grep -rn "ClassScoped" --include=*.go` over the tree returns **one** hit: the constant
itself. Every catalog module today is `data` (`path`, `buffer`, …), `own` (`database`,
`express`, `fs`) or `trusted` (`system`, `workshop`). A `hostfs` module would be the first
`scoped` user, so the grant path is correct by inspection but unexercised. Budget time for
that: the first run of `slop app trust <app> hostfs --config '{…}'` is the test.

### 2.3 Real I/O already has a supported shape

`a.io(work, settle)` (`pkg/actor/actor.go:924-947`) runs `work` on a goroutine, returns a
promise, and settles it in a continuation turn. `fetch` is built on it
(`pkg/actor/modules.go:909`). A filesystem call must use it, because the alternative — a
synchronous `readdir` inside the turn — spends the 5 s JavaScript budget waiting on
`getdents` and gives the actor no chance to yield.

## 3. The API shape: a walk, not a filesystem

The obvious design is to mirror the read half of `fs`: `readFile`, `stat`, `readdir`,
`realpath`. That shape is wrong for this app, for a reason that is easy to miss.

A scan of a home directory is ~10⁵–10⁷ directory entries. If each entry costs a
JavaScript↔Go round trip plus an `await`, the cost is not the syscall, it is the boundary:

```
node-fs mirror:   JS loop → await stat(entry) × N        ⇒ N turns, N promise settles
walk batches:     Go walker → 5,000 entries per call     ⇒ N/5000 turns
```

The second shape also fixes a subtler problem. A `readdir` that returns 200,000 names
allocates a JavaScript array of 200,000 strings, which is exactly the kind of object that
makes a goja heap spike and trips the turn limit for a reason that has nothing to do with
the disk. Batches keep every allocation bounded.

So the module exposes **one workhorse** and a few point operations:

```ts
// the workhorse: a resumable walk that returns a bounded batch
walk(root: string, opts?: {
  cursor?: string,        // opaque; absent starts at root
  maxEntries?: number,    // default 2000, max 20000
  crossDevices?: boolean, // default false
  follow?: boolean,       // follow symlinks (cycle-guarded by dev:ino), default false
  sniff?: boolean,        // read the first 4 KiB for `kind`, default true
}): Promise<{ entries: Entry[], cursor: string | null, done: boolean, stats: {...} }>

stat(path): Promise<Entry>            // one lstat, no follow
readdir(path, opts?): Promise<Entry[]> // one directory, bounded
readlink(path): Promise<string>
realpath(path): Promise<string>       // resolved, then root-checked
read(path, opts: {offset, length}): Promise<{ bytes: Buffer, eof: boolean }>
hash(path, algo: 'xxh3'|'sha256', opts?): Promise<{ digest, bytesRead }>
roots(): string[]                     // what the grant allows, for diagnostics
```

`walk` owns the traversal state in Go (the cursor is the path of the next directory plus
the walk's own stack, serialized), so a scan is:

```
turn A:  await hostfs.walk(root, {maxEntries: 5000})
         (the await ends the turn; the batch comes back in turn B)
turn B:  insert 5,000 rows; if (!done) alarm.at(now+1, 'scan.step', {cursor})
```

That is the same alarm-driven shape `actor.js` already implements for the fake provider
(`scan.start` → `alarm.at` → `scanStep`). The provider is the only thing that changes.

### 3.1 Why `sniff` belongs in the module

`kind` (magic-derived) is used by the UI's format filters and by the `magic` check. Doing
it in JavaScript means opening the file and reading a header from the actor: another
promise per file. Doing it in Go, inside the walk, costs one `pread` of 16 bytes per
entry while the inode is already hot. It is the difference between a scan that runs at
walk speed and one that runs at walk-plus-IPC speed.

## 4. Confinement

The module is a privilege. It must be hard to misuse, and it must be obvious when it is
misused.

```go
type HostFSConfig struct {
    Roots    []string `json:"roots"`    // absolute, cleaned; a call must resolve inside one
    ReadOnly bool     `json:"readOnly"` // default true; false is a second decision
    MaxRead  int      `json:"maxRead"`  // bytes per read(), default 1 MiB
    MaxEntries int    `json:"maxEntries"` // per walk batch, default 2000
    Follow   bool     `json:"follow"`   // symlinks, default false (and cycle-guarded)
    Cross    bool     `json:"cross"`    // mount points, default false
}

func (c *HostFSConfig) Validate() error {
    // roots: absolute, filepath.Clean, no "..", at least one, at most 8
    // the roots must not contain each other (a parent root makes the child meaningless)
    // readOnly false is allowed but logged at activation
}
```

Every call resolves its argument and then checks containment **after** resolution:

```go
func (c HostFSConfig) allow(p string) (string, error) {
    if !filepath.IsAbs(p) { return "", errNotAbs }
    clean := filepath.Clean(p)
    real, err := filepath.EvalSymlinks(clean)      // resolves every link
    if err != nil { return "", err }               // ENOENT/ELOOP surface as errors
    for _, root := range c.Roots {
        if real == root || strings.HasPrefix(real, root+string(filepath.Separator)) {
            return real, nil
        }
    }
    return "", errOutside
}
```

Three properties this buys, and one it does not:

- `..` cannot escape, because the path is cleaned and resolved before the check.
- a symlink pointing outside a root is refused, because the check is on `real`.
- `readlink` is still allowed inside a root (it returns a string; it does not follow).
- it does **not** stop a directory being replaced between the check and the open
  (TOCTOU). The mitigation is `O_NOFOLLOW` on opens and `lstat`-based directory reads; a
  determined local attacker who can rename directories under a granted root is already
  beyond what an app-level check can promise. Say so in the module's doc string.

## 5. Server gate, grant, and what the app does with it

Three independent gates, all of them necessary:

```yaml
# slop.yaml — the module does not exist on a server that has not opted in.
actors:
  hostfs:
    enabled: false          # a server that turns this on is trusting every app it hosts
```

```bash
# one app, one set of roots, one admin decision
slop app trust ncdu hostfs --config '{"roots":["/home/manuel"],"readOnly":true,"maxEntries":5000}'
```

```js
// actor.js — the only app-side change
const hostfs = use('hostfs');
if (hostfs) { /* scan from the disk */ } else { /* the fake provider, as today */ }
```

The last line is the payoff of the provider seam: `scan.start` already takes
`{provider}` and already refuses anything but `fake`
(`actor.js`: `only the fake provider is implemented`). Implementing `hostfs` means
accepting that value and routing `scanStep` to `hostfs.walk` instead of
`lib/fake.js` + `lib/index.js`. Index, query compiler, cache, API, dock, tiles, agent and
inline cards do not change.

### 5.1 The provider must keep producing the same rows

The contract is the SQL, not the Go types (guide 01 §3.2). A `hostfs` walk yields
`Entry` records that `lib/index.js` turns into `fs_entries`/`fs_dirs` exactly as the fake
generator does today — including the hardlink rule (first path in sort order owns the
bytes), the sparse rule (`alloc < size` is normal, not an error) and the error rule (an
unreadable directory is a row with `err`, `scanned = 2`). The existing tests assert those
rules on hand-built trees; the same tests can be pointed at a real directory walked by
`hostfs`.

## 6. Cost, in numbers

The estimates below are the ones that decide whether the design is viable; they are
estimates and should be checked by the first implementation, not repeated as facts.

| Step | Estimate | Bottleneck |
|---|---|---|
| `filepath.WalkDir` + `lstat`, warm cache | 50k–200k entries/s | syscalls (4 per entry: getdents amortized, lstat, open, pread if sniffing) |
| goja → SQL insert, 5,000 rows | ~50–100 ms | JSON + SQLite, as measured on the fake fixture (1,094 rows in `setup` was instant) |
| one turn's budget | 5 s | `TurnLimit`, the only hard ceiling |
| realistic end-to-end | 20k–60k entries/s | SQL writes, not the walk |

A 1,000,000-entry tree is therefore ~20–50 s of wall clock spread over ~200 alarm turns,
with the app fully responsive between them. That is the same order as `ncdu` on a cold
cache, and the reason the fake provider was written first: the turn discipline is the
design, and it already works.

## 7. What the change cannot fix

- **The turn limit.** A walk is still N turns. Raising `TurnLimit` from `slop.yaml`
  (`Manager.TurnLimit` exists at `pkg/actor/manager.go:59-97` but is in-process only)
  would cut the turn count, not the work.
- **Consent.** The grant is per app, given by an admin, for fixed roots. There is no
  per-person "scan this folder" gesture. If that matters, the smaller ask in
  `reference/03` §6 (an `openDirectory` picker plus `readdir` on a picked directory) is
  the complementary design: consent once per tree, no standing root grant.
- **Portability of `alloc`.** `st_blocks` is a POSIX notion. On a network filesystem it is
  an estimate; on Windows there is no equivalent. The column stays, with a provider
  signature that says which numbers are real.

## 8. Test list for whoever writes it

1. `Validate` refuses a relative root, an empty list, a root containing `..`, and two
   roots where one contains the other.
2. `allow` refuses `../../etc/passwd`, a symlink to `/etc`, and a path outside every root;
   it accepts a path equal to a root.
3. `walk` over a fixture tree returns every entry once, with `size`, `alloc`, `dev`,
   `ino`, `nlink` correct; hardlinks appear twice with the same `dev:ino`.
4. `walk` on a directory with a mode that denies reading returns the directory with
   `err: EACCES` and does not stop the walk.
5. `walk` with `follow: false` does not descend into a symlinked directory; with
   `follow: true` it visits each `dev:ino` once (a loop terminates).
6. `walk` with `crossDevices: false` stops at a mount point (`/proc` under a root).
7. `read` refuses a length over `MaxRead`; `read` at an offset past EOF returns `eof: true`.
8. `use('hostfs')` is `null` without a grant, `null` after the granting admin steps down
   (`g.Current`), and non-null with a current grant — the class path has no other users,
   so this is the test that matters.
9. A `hostfs` walk and the fake generator produce rows that pass the same
   `lib/index.js` assertions (the contract test).

## 9. Recommendation

Write it, with the walk-batch API. It is ~400 lines of Go, one registration line, one
config key, one help page, and nine tests; and it makes every layer above the provider
real without touching any of them.

If the priority is a **usable tool sooner** rather than a platform capability, the order
inverts: a local sidecar plus `use('fetch')` (30 s, 10 MiB per call, origin allowlisted)
reads a real disk tomorrow with no platform change, at the cost of a process to run and a
secret to keep. Both paths leave the rest of the system untouched, which is the point of
having a provider seam at all.
