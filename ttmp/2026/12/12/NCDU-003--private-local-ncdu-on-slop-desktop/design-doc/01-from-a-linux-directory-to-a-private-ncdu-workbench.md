---
Title: From a Linux directory to a private ncdu workbench
Ticket: NCDU-003
Status: active
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: abs:///home/manuel/code/wesen/slop-worktrees/ncdu-hostfs/pkg/actor/catalog.go
      Note: Trust lifecycle
    - Path: abs:///home/manuel/code/wesen/slop-worktrees/ncdu-hostfs/pkg/host/host.go
      Note: Host composition
    - Path: abs:///home/manuel/code/wesen/slop-worktrees/ncdu-hostfs/pkg/hostfs/root_linux.go
      Note: Descriptor confinement
    - Path: repo://ncdu-app/actor.js
      Note: Baseline actor
    - Path: repo://ncdu-app/lib/disk.js
      Note: Incremental indexing
    - Path: repo://private-app/run.sh
      Note: Owner startup
ExternalSources: []
Summary: Implementation guide for scoped metadata, incremental SQL and private desktop delivery
LastUpdated: 2026-12-12T18:15:00.936333106-05:00
WhatFor: ""
WhenToUse: ""
---

# From a Linux directory to a private ncdu workbench

Implementation edition. The three tickets are implemented in Slop `a77620a7` and ncdu `448ddca`, `9b426a8` and `e8a9eed`. The baseline is ncdu at `d9cdf15` and Slop at `2c208c71`. The examples describe the installed interfaces. The ticket diaries record what subsequently passed. Begin with a disposable directory whose names you are willing to see in a debugger.

## 1. What does the number on the screen mean?

Suppose you want to find out why a directory uses space. Listing files by size answers one question. Adding their sizes answers a different one, and often gives the wrong estimate of disk consumption. Consider three names under the virtual path `/demo`. A virtual path is the name the app displays. Only the server knows where the owner mounted that directory on Linux.

| Name | Length | Allocated | File identity |
|---|---:|---:|---|
| z | 8192 | 8192 | 1:9 |
| a | 8192 | 8192 | 1:9 |
| sparse | 65536 | 4096 | distinct |

A hardlink is a second directory entry for the same file. Linux identifies the file by its device and inode numbers. Here `a` and `z` share both. A sparse file has logical regions with no corresponding allocated blocks. Reading the end position tells us its length. For allocation use the number of 512-byte units reported in `st_blocks`, multiplied by 512. These are example measurements. An actual filesystem may allocate differently.

The owner should see three names, 73,728 unique apparent bytes and 12,288 allocated bytes. Deleting one name need not release any storage. Other links outside the scan, open handles, shared extents and filesystem snapshots are reasons to avoid making a reclaimable-space promise.

### Reproduce the arithmetic

From the ncdu repository, run the following commands. The first loads the actual migrations into in-memory SQLite. The second checks the existing fixture app.

```sh
node ttmp/2026/12/12/NCDU-003*/scripts/01-index-proof.cjs
(cd ncdu-app && node --test 'test/*.test.js')
```

With Node 24 and SQLite 3.53.1, plain SUM returned 81,920. Excluding a name when an earlier name for the same identity exists returned 73,728 and 12,288. The same experiment puts an unreadable directory at `/demo/x/y`. The original indexer returned coverage flags 1, 2, 2 from root to leaf. Here 2 means partial and 1 means complete. The parent learned about the error after the root had already been processed. We will propagate coverage in the same deepest-first pass as byte counts.

## 2. Read the existing program in execution order

A Slop app is a versioned set of files. A store is a unit of persistent data and permissions. The store named `ncdu` contains the code. An instance such as `ncdu1` runs that code against its own data. Another instance can use the same code and contain entirely different data. This distinction matters every time a permission is checked.

An actor is the JavaScript program Slop runs for one store in Goja, a JavaScript engine hosted by Go. A turn is the interval in which its event handler runs with a store transaction. A call that waits for real I/O yields. Its continuation runs in another turn. The user can cancel a scan in between. An alarm is a named, persistent request for a later handler invocation. It has no signed-in visitor.

```text
owner page                  store ncdu1
----------                  -----------
rescan   -- scan.start -->  insert generation, set alarm
                            |
                            v
                            scan.step -- walk --> Go / Linux
                            |        <-- page --
                            v
                            SQL rows and continuation
                            |
                            v
tile     -- q.runMany -->   last complete generation
         <-- row sets --    SQL query
```

The existing path is easy to trace. Start at `ncdu-app/ui/bridge.js`, where `rescan` requests fake data. Read `actor.js` from `startScan` through `scanStep`. It generates every entry, calls `lib/index.js` and loops through every insert. Slicing the array in `writeIndex` changes allocation patterns but never ends a turn. Increasing that slice size cannot solve a turn timeout.

In the opposite direction `lib/components.js` builds a plain JSON expression called an intermediate representation (IR). The actor validates the expression and `lib/query.js` compiles it to SQL and optional JavaScript operations. The bridge batches requests for tiles. A tile receives data and renders it. Keep disk operations behind the actor so the dock and inspector continue to describe the same generation.

### Scope and trust assumptions

Support one owner, one private store, one configured directory per local profile, and local Linux filesystems supporting the resolution flags below. Use UTF-8 names, representable path lengths and integer totals within JavaScript's safe range. Treat filenames, directory changes, page requests and stored expressions as untrusted. Report incomplete coverage instead of silently converting inaccessible data to zero. Keep device and inode identity as decimal text across JavaScript.

The owner trusts the reviewed application version, the Slop binary, the kernel and the account running the profile. A person with control of that account can already read its files. The design protects against other app instances, unauthenticated visitors, unintended content access and changes under the approved directory. It cannot isolate a compromised owner account. The scanner observes a live directory over time. Only publication of the resulting index is atomic.

## 3. SLOP3-044 — put the authority in Go

### What a grant means

A grant is Slop's persisted record that an administrator authorized an app to use a module. `pkg/commands/actors.go` implements `app.trust` and `app.untrust`. `pkg/identity/trust.go` replaces the old delegate when a grant changes. A delegate is the individual authorization record. Its identifier distinguishes replacement from continued use, even when the configuration is identical.

`pkg/doors/actors/modules.go` installs the lookup on the actor manager. `pkg/actor/catalog.go` decodes configuration, constructs an object once and intercepts calls to check current trust. The lookup uses the app name. Consequently the existing check cannot distinguish two stores running ncdu. Add the delegate identifier to the grant supplied to the loader and check store and version using `kernel.Running` from `pkg/kernel/apps.go`. Never accept these identities from a page argument.

```text
server enabled and desktop owner authenticated
    |
    +-- server pins approved directory
    |
app.trust for ncdu and hostfs
    |
    +-- current delegate, selected root
    +-- running store == ncdu1
    +-- running version == reviewed snapshot
    |
    v
use("hostfs") in the approved actor
    |
    +-- revalidate when dispatching work
    +-- revalidate before returning metadata
```

Use `ClassScoped`. An HTTP sidecar would introduce another listener and a second authentication protocol. The in-memory `fs` provided by `pkg/actor/memfs.go` has a different contract and must retain it. Register the new module only after the server validates desktop mode and a loopback listener. An absent root leaves the module disabled. Refuse a filesystem root of `/`. Do not include the app's own data, browser profile or credentials in the scan.

### Module API reference

The server configuration under `actors.hostfs` selects an absolute directory and an owner-defined identifier. The grant configuration selects that identifier, the target store and the reviewed snapshot number. Use a fresh identifier when changing roots. The launcher sets the label from device and inode. The page sees `/demo` regardless of the physical location. There is no request to choose an arbitrary host directory.

```ts
type Grant = {
  root: string
  store: string
  version: number
}
type Entry = {
  name: string
  kind: string
  size: number
  alloc: number
  mtime: number
  nlink: number
  linkKey: string
  err: string
}
type Page = {
  entries: Entry[]
  next: string    // empty at end of directory
}
interface HostFS {
  walk(dir: string, cursor: string): Promise<Page>
}
```

`dir` is relative to the pinned root, with `"."` denoting the root. The actor supplies it from the directory queue. Each record carries a basename, kind, size, allocation, modification time, link count and identity for hardlinks. The actor derives the virtual path, parent and extension. Kind initially distinguishes filesystem types only. A filename extension supplies no evidence of content integrity.

For example, suppose the first snapshot has number 1. The following fragment belongs in the server configuration. The matching grant belongs to the app named ncdu. The label identifies the approved directory, while the store selects who may call the module.

```yaml
actors:
  hostfs:
    root: lab
    path: /srv/ncdu-lab
```

```json
{"root":"lab","store":"ncdu1","version":1}
```

An initial call to `walk(".", "")` may deliver the name z. The actor stores it as `/demo/z`. The next call uses the returned position with the same dot directory. A later child named x gets its own first call `walk("x", "")`. This distinction explains why a single global position cannot describe a whole directory tree.

Each page covers one directory. Saving its continuation in SQLite avoids keeping an open descriptor per level of recursion. Use a bounded directory read and return the Linux directory position as opaque decimal text. A directory position is meaningful only for that directory during this walk. Never calculate the next value by adding the number of entries. On an interrupted scan start a fresh generation if the directory may have changed. Stable traversal across concurrent renames would require filesystem snapshots.

### Open the object under the restriction

Checking a canonical path and subsequently opening it performs two separate lookups. A rename can change an intermediate component. Pin the owner-approved root by opening it once without following links. For each directory and each entry resolve relative to that descriptor using Linux `openat2`. Require `RESOLVE_BENEATH`, `RESOLVE_NO_SYMLINKS` and `RESOLVE_NO_XDEV`. The last restriction includes bind mounts. See the [Linux openat2 manual](https://man7.org/linux/man-pages/man2/openat2.2.html) and [Go's explanation of traversal-resistant APIs](https://go.dev/blog/osroot).

```text
walk(dir, cursor)
    open directory below root, directory only
    restore cursor if present
    read one bounded group of directory records
    for each name other than dot and dot-dot
        open metadata handle from root, no follow
        stat that handle and close it
        return a row or a sanitized coverage error
    save position, close directory
    return entries and next
```

Use `O_PATH | O_NOFOLLOW` for metadata. With the resolution flags this lets the last component describe a link itself. Never open its target. Directory opens require `O_DIRECTORY`. A FIFO must not block a scan and a device must never receive a data read. Sanitize errors before they reach the page. A local Go probe opened a child, rejected following a symlink and rejected a parent escape. Test mount boundaries separately. If the kernel lacks the required primitive, explain that at startup instead of falling back to a weaker open.

Bind the asynchronous function through `Actor.io` in `pkg/actor/actor.go`. Copy arguments before leaving the VM. The worker handles Go values only. Translate them back inside the settlement callback. Returning a page after the delegate changed would disclose information to a revoked actor. Check the captured delegate against current trust before settlement, and discard the page on mismatch. This cannot withdraw metadata already delivered.

## 4. NCDU-002 — make work durable in small steps

### A generation and its work queue

A generation is one attempt to index the directory. `sql/001_index.sql` already keys file and directory rows by generation and path. A row in `fs_gen` describes an attempt. The most recent attempt can be running or failed while the previous complete one still answers queries. Put new bookkeeping in a new numbered migration. Slop verifies existing migration contents.

Use `fs_dirs` for totals and the small `fs_work` queue in `004_walk.sql` for unfinished work. Separate work rows let us remove finished bookkeeping without deleting published directory totals. Each newly discovered directory needs a cursor and a flag telling the walker whether enumeration finished. The phase in `fs_gen.note` tells the alarm whether to enumerate, account for files or propagate totals. Index the queue by generation and pending state so finding the next directory does not revisit all completed entries. Keep a single running generation because `pkg/actor/modules.go` replaces an alarm with the same name.

```text
scan.start
    allocate generation G
    create /demo as pending
    schedule scan.step(G)

scan.step(G)
    read G and one pending directory D
    remember the cursor C
    page = await hostfs.walk(relative(D), C)

    // A new turn begins here.
    if G stopped or D no longer expects C
        discard the result
    else
        upsert entries keyed by G and path
        enqueue newly discovered directories
        save page.next or mark D enumerated
        continue with the next directory after I/O
```

The cursor and inserts must commit together. If the cursor advances alone the next page skips entries. If inserts commit alone a retry can count them twice. The implementation starts with one alarm. Subsequent walk calls naturally resume in fresh transactions. Between SQL-only pages, `await time.sleep(0)` ends the current turn. This matters because the Slop scheduler polls once per second. Use primary keys for rows and derive totals from the finished set. Keep cancellation a state change checked again after every await. Never apply a late page to whichever generation happens to be newest.

A one-shot alarm is removed when it fires. See `pkg/actor/manager.go` around the deletion of `_alarms`. A crash during I/O may therefore leave a running record with no next alarm. Give the owner a cancel and restart path even if the progress display is motionless. Preserve the previous complete result. Starting again is simpler and more honest than promising exact continuation through arbitrary directory changes.

### Count a hardlink exactly once

If `z` arrives in the first batch, we cannot know yet whether `a` will appear. Wait until enumeration completes. Choose the smallest path in SQLite BINARY order for each hardlink identity. Use one ordering everywhere, including tests with non-ASCII names. The decision for the example is independent of page order.

```sql
SELECT e.path, e.size, e.alloc
FROM fs_entries e
WHERE e.gen = ?
  AND (e.link_key IS NULL OR NOT EXISTS (
    SELECT 1 FROM fs_entries f
    WHERE f.gen = e.gen
      AND f.link_key = e.link_key
      AND f.path < e.path COLLATE BINARY
  ))
```

Index `(gen, link_key, path)`. In the implementation page the outer rows by path, keep every name for file counts, and use the ownership test only for byte contributions. A path that loses ownership contributes to duplicate allocation. This distinguishes another name for the same inode from a different file with identical content. Content duplicates require reading files and are out of scope.

Now each directory has its direct contributions. Visit directories deepest first and add each total to its parent. A child with partial coverage sets its parent partial in the same operation. When the root has been processed, mark the generation complete. A complete generation can describe a partially readable tree. The first word concerns processing and the second concerns what was observable.

```text
directory       direct      after propagation
/demo/x/y       denied      partial
/demo/x         0           partial
/demo           73728       73728, partial
```

For a very wide directory, a single SQL aggregate over all its names can still monopolize a turn. Page the accounting phase as well. Measure maximum observed turn duration, rows per page, serialized bytes, total scan time and memory with a wide directory and a deep tree. Slop's five-second turn limit is a ceiling. Use measured headroom to choose work per turn. Do not use the three-row experiment as a throughput benchmark.

### Preserve the query boundary

An owner selecting large files creates an expression equivalent to the following example. `of` names the input to each operation. Read from the innermost object outward.

```json
{
  "op": "limit",
  "n": 3,
  "of": {
    "op": "orderBy", "field": "size", "dir": "desc",
    "of": {"op": "tree", "path": "/demo"}
  }
}
```

The three names appear with `sparse` first. Their displayed lengths sum to 81,920. The directory's unique length is still 73,728. Use the directory row for that number. Do not derive it from a limited table or a raw sum in `scan.status`.

The current `lib/query.js` uses `new Function` for `whereJs` and function-valued grouping. The browser's worker cannot isolate code that later executes inside Goja. In the private build accept only declarative filters, fixed field names, sort directions, field grouping and bounded limits. Validate recursively at the actor boundary before execution, explanation, cache reuse or any nested batch. Bind values in SQL. Match directory prefixes literally so that `_` and `%` in a directory name do not broaden the result. Render names as text.

The separate reviewed private entry point omits the agent, file reads, simulated verification, plans and executable tile mappings altogether. Share the query compiler and UI primitives with the demo. Never fall back to fake data when a grant disappears. The original `layout/{self}` rule remains correct for the fixture app. A private build need not persist layout if it has no document capabilities.

### Private actor action reference

| Action | Owner supplies | Owner receives |
|---|---|---|
| scan.start | empty object | new generation |
| scan.status | empty object | latest attempt, progress, current result |
| scan.cancel | generation | stopped attempt |
| q.run | declarative IR | rows from a complete generation |
| q.runMany | named requests | results from the same generation |

Use explicit admin requirements in the private store. Slop's store-level access decides who can invoke an action. The host grant decides what the actor can do. An admin requirement alone cannot stop a sibling instance from using a module. A grant alone cannot decide who should see SQL rows.

## 5. NCDU-003 — run the whole path privately

### Why a second profile is necessary

`scripts/local-up.sh` reuses a listener, signs in through `--local`, grants guest access and enables model policy. The development form accepts a chosen email. A loopback listener limits network reachability but does not authenticate local users. Keep the demo profile separate and use Desktop's launch-secret mechanism for real metadata.

Read `pkg/config/config.go` for `CheckDesktop`, `pkg/doors/auth/desktop.go` for the one-time exchange, and `desktop/src/main/settings.ts` for listener and host construction. The launcher starts the same Slop server in desktop mode. It does not require a change to every installed Electron profile.

```text
owner launcher                       Slop
    generate private launch secret
    start dedicated server --------> check desktop config
    exchange secret ---------------> authorize owner CLI
    stage reviewed code -----------> ncdu snapshot
    create private instance -------> ncdu1
    grant root + store + version --> restart actor
    obtain one-time sign-in -------> owner session
    open workbench ----------------> scan disposable tree
```

Keep secrets out of command arguments, source directories, shell traces and logs. Use owner-only permissions for the profile. Stage just the manifest, scripts, styles and migrations used by the private app. A gitignore file is not a deployment manifest. Never stage credentials or include the scan root in a push. Start the server in tmux, wait for its own readiness and refuse to reuse an existing listener. Do not grant guests, delegate a model budget or configure a remote provider.

### First laboratory run

1. Make an empty private profile and a disjoint throwaway tree. Create two hardlinks, a sparse file, a nested unreadable directory, a symlink to an outside sentinel and a FIFO. Run as an ordinary user. Read actual lengths and blocks using an independent stat walk.
2. Start with hostfs absent. Verify the module is unavailable. Enable the approved root and install the reviewed snapshot. Before granting, the app must not enumerate anything. Check a second instance after granting the first.
3. Start a scan. Observe the attempt identifier and progress. Cancel between dispatch and settlement. Confirm that the canceled generation cannot become the current result. Rescan and compare every root total and partial flag to the independent walk.
4. Query the sample tree. Inspect the literal names and sparse allocation. Try a nested executable predicate, a guest request and a stale version. Review the server log for metadata leakage. Confirm no model or external fetch is needed.
5. Restart with the same profile. Read the completed result, then revoke trust and exercise a new scan. Check the old grant cannot authorize another page. Remove the disposable profile once the owner is finished with the result.

### Revocation and erasure

Revocation controls future host access. A stored filename is already a copy. A private owner may still read a previous index after revocation. An updated app with ordinary access to that store can also read it. Review code before updating and use a fresh profile before installing unrelated code. A stronger grant does not repair unsafe reuse of old data.

For a dedicated profile the simplest complete logical purge is to stop the server, invalidate its credentials and explicitly retire the whole isolated profile including SQL, caches and logs. Clear browser site data separately. Never derive a deletion path from an actor argument or a scanned path. This does not erase external backups or guarantee physical erasure. Avoid creating extra copies in the first place.

## 6. Run the implementation

The launcher expects the two worktrees in sibling locations under `~/code/wesen`. It runs the Slop code from `slop-worktrees/ncdu-hostfs`. You need Linux, Go with SQLite build support, Node, pnpm, Bash, Python 3, tmux and OpenSSL. Use a regular account. The test deliberately removes read permission on a directory and expects an access error.

```sh
cd ~/code/wesen/2026-12-13--ncdu-agent
python3 private-app/smoke.py
```

The test refuses an existing profile. It creates its own temporary scan root, stages just the required files and consumes its one-time owner link. It verifies the result against a separate stat walk and checks restart and withdrawal before removing the profile. The final run observed 206 non-directory entries, three child directories, 65,542 unique bytes, 4,096 allocated bytes and a partial root. Do not hardcode the allocation in a test. It depends on the filesystem.

In an earlier implementation each page scheduled a fresh alarm. From the start reply, the first completed status was observed after 8.39 seconds. With the continuation loop, it was observed after 0.47 seconds on the same fixture. Both numbers include CLI overhead. This comparison motivated the implementation change. It does not predict throughput on larger trees.

### Interactive run

Use your own approved absolute path in place of the example. Do not choose a directory that contains the private profile. The command creates `private-app/state` and starts a dedicated tmux session named `ncdu-private` on loopback port 18320.

```sh
cd private-app
./run.sh start /absolute/path/to/approved-directory
```

Open the printed local login file in a private browser profile within two minutes. Sign in using the first link, return to the file and select the second link to establish the live-host session. Choose Scan directory. `main.tsx` polls status while running. The published generation selects the RTK Query result. The controls below use the same private credentials as the launcher.

```sh
./run.sh cli call ncdu1 scan.status '{}' -o json
./run.sh stop
./run.sh restart
```

Restart reuses the installed snapshot. If the sign-in link expired, restart to obtain a new one. When retiring the profile, the following last command permanently removes the profile including the index, local credentials and logs. Run it only after deciding to discard that data.

```sh
./run.sh cli app untrust ncdu hostfs
./run.sh stop
./run.sh purge --confirm-private-profile
```

### What was verified

The HTTP test performed the Desktop callback and live-site exchange, checked replay denial and obtained a live view. A separate jsdom test ran the compiled React application against a controlled Slop bridge and selected a filename containing markup. A connected graphical browser was unavailable. A manual end-to-end visual walkthrough remains useful. Review `private-app/README.md` and `private-app/smoke.py` for the operational contract.

## 7. Review map and delivery order

Start with the filesystem package in the Slop worktree. Exercise it through a small actor before debugging the app. Next implement generation transitions against the SQLite test helper. Finally join the two using the authenticated launcher. This separates a missing grant from an empty directory and a failed SQL transaction.

| Where to read | Question to answer |
|---|---|
| Slop `pkg/host/host.go` | When is the module installed? |
| `pkg/actor/catalog.go` | What is cached and what is rechecked? |
| `pkg/actor/actor.go` | Where does the next transaction begin? |
| `pkg/host/modules_test.go` | How does an admin grant reach a running actor? |
| ncdu `sql/001_index.sql` | Which keys prevent duplicate rows? |
| `test/helpers/db.js` | Can the accounting test run without a server? |
| `lib/ir.js` and `lib/query.js` | Which expressions can execute code? |
| `ui/bridge.js` and `ui/views.js` | Where does the demo assume a particular home path? |

Run the following in the Slop worktree to verify the package. The SQLite build tag is required by this repository. Run the ncdu tests from section 1 in the other checkout. Record commands, revision, observed output and unresolved tests in each ticket diary.

```sh
go test -tags sqlite_fts5 ./pkg/hostfs ./pkg/host
go test -tags sqlite_fts5 ./...
go build -tags sqlite_fts5 ./...
```

### Later

- **Content checks** need a separate decision about reading bytes and reporting findings.
- **Duplicate detection** requires content hashes beyond inode accounting.
- **Model access** requires an isolated evaluator and an explicit disclosure policy.
- **Trash operations** need independent authorization and review of changed files.
- **Portable traversal** needs equivalent mount and link semantics on other kernels.
- **Desktop folder picker** can follow once the owner workflow has been verified.
