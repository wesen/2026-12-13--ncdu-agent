---
Title: Publishing disk snapshots to the SQLite workbench
Ticket: NCDU-008
Status: active
Topics:
    - disk-usage
    - slop
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/lib/disk.js
      Note: Query preparation
    - Path: repo://private-app/actor.js
      Note: Actor routes
    - Path: repo://private-app/run.sh
      Note: Mount and credentials
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T23:50:54.602993927-05:00
WhatFor: ""
WhenToUse: ""
---

# Publishing disk snapshots to the SQLite workbench

**NCDU-008 • Intern implementation guide**

A person wants to know where the disk space on a machine went. They need to browse the largest directories, ask the agent about a specific subtree and save a report with evidence. The machine doing the measurement may have no Slop installation. Treat the measurement as a document that can be collected once and delivered later.

This design moves all filesystem access into an independent Linux command. Slop receives metadata through authenticated HTTP requests. Its JavaScript actor validates batches and publishes a complete generation in SQLite. Existing query builders, tiles, threads and report exports remain consumers of that index. We remove the earlier host filesystem extension from Slop. No WebAssembly runtime or new backend primitive is required.

## 1. Read this first

A **source** is a label such as `laptop` for one series of measurements. An **upload ID** identifies one immutable archive across network retries. A **generation** is the store's local integer key for the rows of that upload. An app **snapshot** is a deployment of code, separate from the disk measurements. The scanner chooses the upload ID. SQLite assigns the generation. The admin chooses the source associated with the publishing credential.

```text
Machine being measured               Slop Desktop or server
----------------------               ----------------------
Linux metadata
     |
     v
disk-scan  ---> private NDJSON
                     |
              bounded HTTP POST ---> mount API policy
                                            |
                                      JavaScript actor
                                            |
                                      SQLite generation
                                            |
                                  published query surface
                                     /             \
                                browser          JS eval
                                                   |
                                           agent and reports
```

This is a one-way transfer. The actor has no method for initiating a directory walk. The publisher cannot send SQL. A model can ask the existing read-only tools to query published rows. The user can browse the last successful upload during the next import.

### Supported input

- A single clean absolute Linux directory below the filesystem root. Use the native no-symlink, no-cross-mount traversal policy. Exact relative exclusions remove named paths and their descendants. Use an ordinary user account. Each regular file contributes its logical size, allocated bytes, modification time and link count. Collect directory summaries and bounded diagnostic categories. Do not read file contents.
- Use UTF-8 names representable in JSON and SQLite. The logical root is `/demo`. Do not send the local absolute root. Preserve case, spaces and literal punctuation. A descendant has exactly one slash between nonempty components, no dot or dot-dot segments, and no NUL. A filename containing a newline is encoded using JSON escaping.
- Counts and byte values are nonnegative integers representable exactly in JavaScript. Modification time is a signed integer in Unix seconds. Disappearing entries, unreadable directories and deliberately omitted subtrees affect coverage. A live walk describes observations over time. For a point-in-time filesystem view, scan a separately prepared filesystem snapshot.
- The first implementation supports full inventories, one writer per upload and sequential batches. Only an authorized publisher for a source can contribute its measurements. Treat every body, path, count and response as untrusted. Authorization cannot prove that a machine actually contains the reported data.

### A worked result

Suppose `/demo/a/cache` occupies 8,192 allocated bytes, has length 6,000 and is also named `/demo/b/cache`. A separate `/demo/a/log` is 100 bytes long and has 4,096 allocated bytes. The inventory has three file names.

| Directory | Names | Logical | Allocated | Duplicate |
|---|---:|---:|---:|---:|
| `/demo/a` | 2 | 6,100 | 12,288 | 0 |
| `/demo/b` | 1 | 0 | 0 | 8,192 |
| `/demo` | 3 | 6,100 | 12,288 | 8,192 |

The first binary-sorted observed name owns a hard-linked file. A flat file query sees 20,480 bytes of allocation across names. Directory accounting charges 12,288. Removing one name need not free its allocation. Never sum ancestors with descendants. The directory count excludes the directory itself. A missing subtree makes the totals incomplete, even if every uploaded row was accepted.

## 2. Follow the existing application

The starting revisions are `9ebe2a5` in ncdu and `4008adc2` in the Slop hostfs worktree. Paths below are relative to the indicated checkout. A Slop app supplies the code. A store supplies a persistent database and an actor, the server-side JavaScript instance responsible for that store. The private launcher publishes the app `ncdu` and mounts the data store `ncdu1` at `/ncdu`.

Before this change, `private-app/actor.js` built a scanner with SQL, an alarm, a host filesystem module and a time module. `ncdu-app/lib/disk.js` selected a pending directory, waited for a page, inserted entries, then made separate accounting and directory rollup passes. The Slop actor repeatedly switched between Go and JavaScript. A home walk in a previous measurement visited about 3,225 entries per second, with the Slop process writing approximately 81 MiB/s during a short sample. That observation motivates measuring the write path. It does not establish the speed of this design.

The important discovery is that the JavaScript query API already uses SQLite. Read these files in order.

1. `ncdu-app/lib/components.js` creates fluent query objects. Calls such as `files().bigger("100MB")` describe the operation without performing a scan.
2. `ncdu-app/lib/ir.js` defines a serializable intermediate representation. An ordered, limited query is a tree of operations over a source.
3. `ncdu-app/ui/eval-worker.js` provides the isolated JavaScript environment. `ncdu-app/ui/agent.js` limits model RPCs. Direct HTTP publishing is outside that capability set.
4. `ncdu-app/lib/disk.js` resolves a completed generation and checks declarative operations. `ncdu-app/lib/query.js` compiles them into parameterized SQL. `ncdu-app/lib/workbench.js` binds queries to saved views and tiles.
5. `ncdu-app/sql/001_index.sql` defines generations, files, directories and errors. `002_results.sql` holds saved views and result storage. Existing migration bytes are immutable. A new migration records upload state and retires the former work queue.

Keep the public actor actions `q.run`, `q.explain`, `q.runMany`, `file.stat`, `scan.status` and `scan.errors`. Remove scan scheduling and the actor's directory reader. The example app's synthetic fixture remains independent.

## 3. Build the standalone collector

Create a separate Go module in `disk-scan/`. Put command parsing in `cmd/disk-scan` and scanning, archive construction and publishing in library packages. Use Glazed for command arguments and a structured summary row. There is no dependency on a Slop server, SDK, CLI or database.

The following commands illustrate the intended workflow from the module root. The archive and credential live in a private directory outside the root being scanned.

```sh
go run ./cmd/disk-scan /srv/projects \
  --source laptop --exclude private \
  --archive /var/tmp/my-scan/projects.ndjson

go run ./cmd/disk-scan \
  --replay /var/tmp/my-scan/projects.ndjson \
  --publish http://apps.localhost:18321/ncdu/api \
  --token-file /var/tmp/my-scan/publisher.token
```

A single invocation can combine collection and publication. The archive is the unit of retry. A new walk creates a new ID even if the label and root match. Replaying a completed archive should do no new indexing. Keep the archive owner-only. A standalone publisher can transfer it to a different approved server later.

### Directory enumeration

Preserve the tested Linux constraints from Slop's earlier `pkg/hostfs/root_linux.go` in the independent program. Pin the root with `openat2`. Resolve paths beneath the pinned descriptor, disallow intermediate symlinks and other mounts, and inspect children through metadata-only descriptors. Use `fstat`. A symlink to an external directory is never traversed. Hard links outside the tree do not give a new pathname inside the scan.

Use a bounded number of workers for directory reads. One coordinator owns the output stream and mutable counts. Avoid making worker completion depend on finding an idle worker to accept each child. An available worker requests a pending directory. Return bounded pages, including a terminal indication. A page with no visible entries may still have a next cursor. Use context cancellation to stop all workers on an archive error.

```text
pending = [root]
while pending or work in flight:
    give ready workers pending directories
    on returned page:
        apply exclusions before emitting any path
        enqueue observed subdirectories
        record incomplete coverage and diagnostics
        for each regular file:
            append its metadata to a file batch
            add one name to its parent
            account by device and inode if multiply linked
        continue the directory until the last page
flush link accounting and fold directories deepest first
emit directory summaries, diagnostics and final counts
```

Store one summary per directory and one ownership record per multiply linked inode. Do not hold the complete file list in RAM. Charge ordinary files immediately. For linked files, remember the smallest observed path independently of arrival order. Either defer the charge until ownership is known or reassign the charge when an earlier path arrives. Include duplicate allocation in every nonowning parent. Propagate the partial bit and accumulated totals from child to parent exactly once. A directory excluded by policy should leave its parent partial without recording the excluded name.

A naive recursive sum works for a static tree without links. It breaks when two workers observe names for the same inode in different directories. This is the reason for one owner of the accounting state. An actor-side recomputation would require a second full pass over all names.

## 4. HTTP and archive contract

Use a base URL ending in `/ncdu/api`. Route keys inside `defineActor({http: ...})` start with `/api` because the mount removes its own `/ncdu` prefix. JSON is sufficient for the first wire format. A single POST per path would spend most of its time on request dispatch and transaction commits.

| Method and suffix | Purpose |
|---|---|
| `POST /scans` | Open or find a scan by source and upload ID |
| `POST /scans/:id/files` | Append regular file metadata |
| `POST /scans/:id/dirs` | Append final directory summaries |
| `POST /scans/:id/errors` | Append normalized scan errors |
| `GET /scans/:id` | Read progress and the next batch number |
| `POST /scans/:id/complete` | Verify counts and publish |

The archive is newline-delimited JSON. Each line describes one request by route and body. The first line opens the scan, middle lines carry typed row batches and the last line declares completion. Keep the opening ID stable. A 128-bit random value encoded as lowercase hexadecimal provides a portable upload key. Do not use a machine name or local root as the identifier.

```json
{
  "id": "00112233445566778899aabbccddeeff",
  "source": "laptop",
  "v": 1
}
```

The following examples show request bodies. The first global batch number is zero. The same counter advances across all three row types.

```json
{
  "batch": 0,
  "rows": [
    {
      "path": "/demo/a/log",
      "size": 100,
      "alloc": 4096,
      "mtime": 1770000000,
      "nlink": 1
    }
  ]
}
```

Derive basename, parent, extension and depth from the logical path at the receiver. The file route establishes the kind. A directory summary includes `path`, `bytes`, `alloc`, `nfiles`, `ndirs`, `dup_bytes` and `scanned`, with 1 for covered and 2 for partial. The errors route carries `path` and a short `err` category. Avoid exception strings containing local paths. An example completion for an inventory with that one file, its parent and the root follows.

```json
{"batches":2,"files":1,"dirs":2,"errors":0}
```

The sender batches by encoded body size. Slop's `pkg/registry/api.go` sets a default request ceiling of 1 MiB. Count the JSON envelope and any escapes. Choose a smaller row target only when a measured actor-turn or SQL parameter limit warrants it. Start with one bounded batch in flight. A global sequence then makes the resume cursor unambiguous.

### Retries and atomic publication

```text
open               append                complete
  |                   |                      |
  v                   v                      v
uploading  ---->  uploading  ---------->  published
                     |                       |
                 next batch               immutable
                     |
             duplicate POST
             compare receipt
```

A receiver stores a receipt keyed by generation and batch number. Include the route and a SHA-256 digest of the body so an acknowledged batch cannot silently change. Insert rows, advance the counter and save the receipt in one actor turn. A turn executes inside the store's SQLite transaction. A thrown database error aborts it. Avoid catching an insertion failure and returning an ordinary success from that same turn.

```text
append(auth, id, type, body):
    find upload owned by auth.source and id
    if receipt exists:
        accept only an identical retry
    require upload open and batch == next
    validate every row and normalize paths
    bulk insert with bound values
    insert receipt and advance count in same turn
    return acknowledged progress

complete(auth, id, manifest):
    compare receipt count and row counts
    require exactly one root and consistent root counts
    publish generation in this transaction
    return its generation number
```

A network failure after commit is indistinguishable from a lost request at the sender. On replay, open the same ID, consult the next sequence, and verify the archive corresponds to the accepted prefix before continuing. Replaying exact batches against receipts is also sufficient. A conflicting retry is rejected. A missing last line leaves a private staging generation. Keep older complete generations readable. A late completion of an older upload must not move the default query selector backwards.

## 5. Authorization and privacy

Configure the existing mount API policy in the launcher. Enable required `apiToken` authentication under `/api` and allow only the named ingestion routes. The browser path remains a normal owner session. A plain mount ignores bearer credentials unless the middleware is enabled. Read Slop's `pkg/doors/pages/apichain.go`, `apitoken.go` and `actors.go` before debugging a rejected request.

Issue a dedicated, revocable delegate restricted to the target store, interact level and write effect. Give it an application claim identifying its source. The actor must require that claim and compare it with the opening request and the stored source for every later route, including status. Slop resolves a delegate's claims for the running application under `ctx.visitor.claims`. Keep unrelated data actions at admin level. Check the effective permissions of this credential in a real mount. A claim alone is an application constraint, not a platform-wide access rule.

- The scanner reads an owner-only token file. Do not place the token in a URL, command argument, archive, log or model prompt. Reject redirects and use HTTPS away from loopback.
- A privileged sender can fabricate measurements. Validate structure and consistency, use parameterized SQL, and describe reports as measurements supplied by the source. Completion checks cannot independently verify every filesystem fact.
- Exclusions apply on the scanning machine. Filenames can still reveal private facts. Keep existing tool-result approval and the default Auto setting off. A publisher credential has no place in the browser or agent.
- Retire the original native capability, its configuration and its trust grant. Do not delete the owner's SQLite profile or transcripts. Keep an existing scan intact until the cutover can be performed safely.

## 6. Index and query implementation

Add an immutable migration with upload metadata and receipts. Use `fs_gen.gen` as the foreign identity throughout the index. Store the source, upload ID, next batch and accepted counts separately. Keep indexes on paths and generation so submitting the next page cannot require counting every imported row. A table of standalone source objects can wait until a source owns settings beyond its label.

```text
upload (source, id, gen, next, counts)
                      |
                fs_gen (gen, state)
                 /       |         \
          fs_entries   fs_dirs   fs_errors
                      |
           receipt (gen, batch, digest)
```

Receipts belong to a generation, independent of any individual directory. Use a bounded multi-row insert with placeholders or an INSERT SELECT over bound JSON when supported by the live actor. Confirm the actual Slop SQL permissions. Do not assume a Node SQLite fixture and an actor allow exactly the same functions.

A private actor query always resolves a completed generation before planning the SQL. Plain `files()`, `dirs("/demo")` and `tree(path)` refer to the default complete upload. An explicit selector allows a source to opt into its own latest generation or a particular published generation. A requested generation must belong to that source. Preserve this selector through serialization so that a saved query and a newly executed expression agree.

```javascript
const recent = source("laptop").latest()
return await recent.files().top(10).run()
```

```javascript
const prior = source("laptop").at(7)
return await prior.dirs("/demo")
  .where("name", "in", ["node_modules", ".venv"])
  .orderBy("alloc", "desc").limit(10).run()
```

These are target expressions for the eval tool. The model still uses declarative predicates. The compiler binds user data as SQL parameters. A tile is a view over a query. A report is text and figures stored in the conversation. Explicitly state the source, generation and incomplete coverage when comparing measurements.

## 7. Implementation and acceptance sequence

1. Build and test the Go collector in isolation. Use a temporary tree with two hard-linked names, a sparse file, deep directories, an outside symlink, a deliberately skipped subtree and a name that resembles HTML. Check totals using independent stat measurements. Assert the archive includes no local absolute root or excluded names.
2. Exercise the actor with the existing Node SQLite test helper. Import the worked fixture, resend a batch, change an acknowledged row, skip a sequence, interrupt publication, send a bad manifest and resume. Verify the previous generation remains readable until completion. Test source isolation and bound queries.
3. Start a disposable Slop profile with the new mount policy. Verify rejection without credentials and with a different source, then publish from the real executable. Replay the archive, run the browser and agent queries, and restart. Inspect the results after token revocation. Never use a destructive fixture teardown on a populated owner profile.
4. Remove the native module and its tests from Slop after the independent scanner owns traversal tests. Remove the scheduled walk, scan button, onboarding instructions and root-specific Slop grants. Validate the standard backend and confirm the old query and report flows still work.
5. Measure collector time, archive bytes, request count, actor ingest time and publication separately. Compare synthetic inventories with identical metadata. A single local result demonstrates a working implementation. It is insufficient to predict end-to-end performance on the entire home directory.

### Troubleshooting

- A rejected bearer token belongs at the mount policy and credential scope checks. Confirm the request reaches the app's live host and API prefix.
- An incomplete import should be resumed with the same archive. A fresh walk creates a different ID and cannot complete the earlier upload.
- An apparently empty view may have no completed generation. Inspect upload progress before investigating the query compiler.
- A directory smaller than the sum of its file rows may contain linked names. Inspect the duplicate bytes and coverage before treating it as an accounting defect.

### Later

- Add source-to-source comparison and time-series views after stable snapshot selection has proved useful.
- Add retention and explicit deletion with a separate owner-confirmed policy. This release should not discard old measurements automatically.
- Consider incremental change delivery after measuring full snapshot costs. It introduces ordering, deletion and directory reconciliation problems.
- Consider compression or parallel publishing after identifying the measured bottleneck. Neither is required to demonstrate independent collection and HTTP ingestion.
