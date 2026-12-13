---
Title: Profiling a disk snapshot importer from Goja to SQLite
Ticket: NCDU-009
Status: active
Topics:
    - disk-usage
    - slop
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://disk-scan/pkg/inventory/scan.go
      Note: Tuple encoding and accounting
    - Path: repo://ncdu-app/lib/ingest.js
      Note: Batch ingestion
    - Path: repo://private-app/smoke.py
      Note: Mounted rollback
    - Path: repo://ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots/scripts/01-compare.go
      Note: Receiver timings
    - Path: repo://ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots/scripts/02-layout.cjs
      Note: Page accounting
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-13T00:34:27.522954197-05:00
WhatFor: ""
WhenToUse: ""
---

# Profiling a disk snapshot importer from Goja to SQLite

It took about five minutes to walk a home directory containing 21,830,136 regular file names and 3,688,435 directories. The program that wrote the resulting archive then spent more than five minutes sending just a fraction of it to a server on the same machine. Both programs used Go. The server already accepted large requests, opened one transaction per batch and executed one bulk insert. What was taking so long?

The answer depends on what happens to a single path between those two Go programs. Follow a file named `/demo/src/assets/Graph.SVG` through the first receiver. Its name arrives inside a JSON object. A JavaScript program parses the object, splits its path into components, checks them, slices out the name and parent, computes an extension, allocates a different array and serializes the result. SQLite parses that JSON to extract the fields. The application repeats this work for every file, even though the collector already had the name and parent separately.

> [!summary]
> In a controlled replay of 206,052 file rows, the original receiver took 15.019 seconds and the redesigned receiver took 6.857 seconds. Reversing the experiment order produced 22.408 and 7.717 seconds. Both comparisons used the same records and maintained the same indexes. We verified the nine projected file columns after each run. These are measurements of the receiver on a sample. The full home import was still running with the earlier protocol during the experiment.

## 1. Define the operation before measuring it

A disk usage application answers two kinds of questions. A file query asks which names have the largest apparent sizes. A directory query asks how much storage an entire subtree accounts for. Even on a stable filesystem, summing all the file rows can give a different answer from the directory total. Two paths can identify the same underlying file, and a sparse file can occupy fewer blocks than its apparent length suggests.

In this project, an independent Linux program collects metadata and resolves those accounting questions. Slop Computer hosts the workbench, runs its JavaScript actor and owns the SQLite database. An actor turn is a unit of application execution within which the store can commit or roll back several writes together. The actor also serves the query API used by the agent and by saved UI tiles. No filesystem access is required in that process.

The scanner writes a complete archive before publication begins. This separates two elapsed times that have different causes. Collection includes directory enumeration, metadata lookup, accounting, JSON encoding and the archive write. Publication includes reading that archive, sending requests, authorizing them, validating and inserting rows, maintaining indexes and committing progress. In a combined command, the two intervals add.

```mermaid
flowchart TD
    A[Linux directory tree] --> B[Go scanner]
    B --> C[Private NDJSON archive]
    C --> D[Sequential HTTP publisher]
    D --> E[Slop API token middleware]
    E --> F[Goja actor turn]
    F --> G[SQLite staging generation]
    G --> H{Manifest and root agree}
    H -->|Yes| I[Completed generation]
    H -->|No| J[Publication refused]
    I --> K[Query planner]
    K --> L[Workbench, agent and saved tiles]
    style G fill:#ffecc4,color:#212121
    style I fill:#c6f3d1,color:#212121
```

The archive in this investigation occupied 5,692,452,588 bytes. Its manifest recorded 5,431 data batches, including three error records. Adding the three kinds of records gives 25,518,574 rows. The count is useful for understanding progress. It is a poor measure of total data volume on its own. A file buried under a deep dependency tree can use substantially more request bytes than one immediately below the root.

The application limits the encoded body of a request to the mount's 1 MiB default. It counts the JSON envelope and escaping. A short-path synthetic test fit 12,000 files into a 912,001-byte array. The sample of real paths averaged about 4,792 files per request. Any estimate based on a fixed number of files per batch would already be wrong by a factor of more than two for those examples.

## 2. Interpreting the first observations

A useful first measurement separates the client from the server. The uploader sends one request, waits for an acknowledgement, and sends the next. In this arrangement a busy receiver leaves the client waiting. If both processes appear idle, the next question concerns blocked I/O, explicit waiting or another service.

A 15-second `pidstat` sample during the home import gave the following process-level averages. CPU percentages use one logical CPU as 100 percent. The server process includes the Go runtime, the JavaScript interpreter and the SQLite library.

| Process | CPU | Reads in KiB/s | Writes in KiB/s |
|---|---:|---:|---:|
| Slop server | 102.67% | 11.47 | 136,044.53 |
| Publisher | 5.13% | 2,935.47 | 0 |

The server was using about one CPU and had substantial writes attributed to it. That observation justified investigating the receiver. It did not establish that JavaScript consumed an entire CPU. SQLite also executes in the server process. The same sample reported 38,215 KiB/s of cancelled writes. Dividing the write column by the sender's reads and reporting the result as physical device write amplification would be unjustified. Cache behavior, cancelled writes and unrelated activity would all need accounting.

The next experiment measured a request inside the receiver. We read 43 file batches, close to the volume read by the uploader during that sample. They contained 206,052 rows. The script in NCDU-008 loaded the actual JavaScript implementation into Slop's Goja dependency, inserted timing marks around its operations, and ran the real bulk insert against an in-memory database. It supplied a minimal upload lookup and a Go implementation of the digest function. This removed network, authentication, disk commit and most administrative work from the interval.

| Original receiver stage | Mean milliseconds per batch | Microseconds per row |
|---|---:|---:|
| Parse the incoming JSON | 46.67 | 9.74 |
| Compute the digest | 3.73 | 0.78 |
| Validate and transform the rows | 98.75 | 20.61 |
| Serialize the replacement array | 31.59 | 6.59 |
| Transfer to SQLite and execute the insert | 69.03 | 14.40 |

The measured interval was about 250 milliseconds per batch. Parsing and serialization together consumed 78.26 milliseconds, about 31 percent. Adding the row transformation gives 177.01 milliseconds, about 71 percent. The phrase “serialization is slow” misses the largest single interval. The JavaScript loop cost more than both JSON conversions combined.

The scope of that percentage matters. The denominator is time in an instrumented handler with an in-memory database. It excludes much of a real upload. A percentage from this experiment answers where the harness spent its time. To estimate an improvement to the running application, we need a second experiment that includes the new work performed elsewhere.

### Inspecting the loop

The original implementation validated paths before deriving the fields. On the sample path the expression below allocates an array containing `demo`, `src`, `assets` and `Graph.SVG`. Its callback tests whether a component is empty, the current directory or the parent directory. Returning true for any component rejects the row.

```js
p.slice(1).split('/').some(x => !x || x === '.' || x === '..')
```

A more detailed run attributed 55.86 milliseconds per batch to the path checks and 22.67 milliseconds to the numeric checks. These figures include measurement overhead. Two adjacent timing marks alone cost 4.41 milliseconds per batch when placed inside the row loop. A fine-grained timer can perturb the program it measures. We used this run to rank the operations and kept the coarser timings for the cost breakdown.

Replacing the split and callbacks in a benchmark copy with direct substring and suffix checks reduced the map interval from 98.75 to 71.95 milliseconds. Other intervals also ran faster in that trial. The change suggested a useful direction, but it left the cost of allocating the original objects, constructing a second representation and serializing it. We instead examined which information the producer possessed before encoding the first object.

## 3. Choose one representation for transport and insertion

The scanner enumerates a directory and receives each child's basename separately. It needs a complete virtual path locally for accounting, but it can send the two components separately. The receiver can construct the full path by concatenating two validated values with a slash. This choice avoids transmitting both a long parent and a full path containing the same prefix.

Consider a file with an apparent size of 180 bytes and 4,096 allocated bytes. Its modification time is stored in Unix seconds. The first format sent an object with named fields. The second sends a positional tuple whose meaning is defined by the route and the opening protocol version.

```json
{"path":"/demo/src/assets/Graph.SVG","size":180,"alloc":4096,"mtime":1770000000,"nlink":1}
```

```json
["/demo/src/assets","Graph.SVG","svg",180,4096,1770000000,1]
```

A tuple omits the field labels that previously accompanied every row. That saves bytes and introduces a maintenance obligation. A change to field order can produce valid JSON with incorrect semantics. Swapping the apparent and allocated sizes is particularly hard to catch because both are nonnegative integers. The wire tests need values that distinguish the two positions, and the receiver tests must inspect the resulting columns.

| Route | Positions in a version 2 tuple, from left to right |
|---|---|
| `files` | parent, name, extension, size, allocation, mtime, link count |
| `dirs` | parent, name, depth, bytes, allocation, file count, descendant directory count, duplicate allocation, coverage |
| `errors` | virtual path, error category |

The virtual root has name `demo`, a null parent and depth zero. A root with one immediate child directory reports one descendant directory. The manifest includes the root itself, so the receiver expects two directory rows. For an empty root the directory count in the manifest is one. The distinction is easy to lose when writing a completion test.

A file's extension comes from its last dot when that dot occurs after the first character. The Go collector lowercases the suffix. Thus `.env` has the empty extension and `src.tar.GZ` has extension `gz`. The scanner tests also cover a non-ASCII suffix. Go's Unicode case mapping is now the definition used by this producer. Matching columns on a finite sample does not prove identical case conversion for every Unicode string under different language runtimes.

### A worked accounting example

Suppose `/demo/a/log` and `/demo/b/log` identify the same underlying file. Each directory entry reports an apparent size of 180 and an allocation of 4,096. The file table must preserve both names because a user may query either path. The directory table must avoid charging the same allocation twice. The scanner assigns the charge to the lexicographically first observed path and records the other allocation as a duplicate.

| Directory | File names | Bytes | Allocation | Duplicate allocation |
|---|---:|---:|---:|---:|
| `/demo/a` | 1 | 180 | 4,096 | 0 |
| `/demo/b` | 1 | 0 | 0 | 4,096 |
| `/demo` | 2 | 180 | 4,096 | 4,096 |

The root and the charged descendant overlap. Adding their allocation values would double count the file again. This is why an agent reporting cleanup opportunities needs to describe the selected subtrees and how it handled overlaps.

The collector can discover `b/log` before `a/log`. It keeps a record for each multiply linked identity and updates the owner when a smaller path arrives. Only after enumeration does it apply the owner's charge. It then visits directories in reverse discovery order. A child is discovered after its parent, so reversing the order ensures the child contributes its final totals before the parent is emitted.

```text
for each directory page received from a worker
    for each regular file
        emit its database tuple
        increment the number of names in the parent
        if singly linked
            charge the parent immediately
        otherwise
            retain the smallest path for this identity
            attribute the duplicate allocation to the other path

charge the retained owners
for each directory in reverse discovery order
    emit the directory summary
    add its counts and charges to its parent, if present
```

This algorithm explains why the wire representation does not need an inode number for the workbench's existing aggregates. It also describes a limitation. A receiver given only these rows cannot independently reconstruct all hard-link relationships. The publisher is responsible for the accuracy of the accounting. A feature that asks the receiver to identify every path to a specific inode would require additional data.

## 4. A receiver that never iterates file rows in JavaScript

The version 2 receiver still runs JavaScript for every HTTP call. It decides who may append to an upload, which batch is expected, how to handle a retry and whether a generation is ready to publish. Those decisions concern the identity and state of a batch. Their cost need not grow by one JavaScript callback per file.

The receive path in `ncdu-app/lib/ingest.js` contains two kinds of JSON input. Small control messages open and complete a scan. JavaScript parses those into ordinary objects. Data messages carry the large arrays. The actor binds the original body as text to two SQL statements. The first reads the batch number and array length. The second iterates the array inside SQLite and inserts projected rows. Both statements handle the body. The optimization removes the intermediate JavaScript object graph and the second JSON encoding. It does not claim a single parse across separate SQLite statements.

The mount strips `/ncdu` from the external URL. A publisher sends its first message to `/ncdu/api/scans`. Inside `defineActor` the route is `POST /api/scans`. The opening body contains a version, a source label and a random 128-bit upload identifier encoded as 32 lowercase hexadecimal digits.

```json
{"v":2,"source":"laptop","id":"00112233445566778899aabbccddeeff"}
```

The source label selects a series of measurements. An upload ID identifies one immutable attempt across network retries. A generation is the local integer key of the rows in SQLite. Keeping these identities separate lets the receiver assign generations in opening order, while the sender can repeat a request without knowing a database key in advance.

| External method and path | Actor operation |
|---|---|
| `POST /ncdu/api/scans` | Open an upload or recover the existing one |
| `POST /ncdu/api/scans/:id/files` | Insert regular file tuples |
| `POST /ncdu/api/scans/:id/dirs` | Insert directory totals |
| `POST /ncdu/api/scans/:id/errors` | Insert normalized access errors |
| `GET /ncdu/api/scans/:id` | Return counters and the next batch number |
| `POST /ncdu/api/scans/:id/complete` | Check the manifest and publish |

The first file request can be quite small. A complete walkthrough with one file and two directories makes it possible to reason about the counters without relying on the scanner.

```json
{"batch":0,"rows":[["/demo/src","Graph.SVG","svg",180,4096,1770000000,1]]}
```

The following request goes to the directory route. The receiver increments the same sequence regardless of route. The child has one file and no child directories. The root includes the child, so its descendant count is one.

```json
{"batch":1,"rows":[["/demo","src",1,180,4096,1,0,0,1],[null,"demo",0,180,4096,1,1,0,1]]}
```

The final body is `{"batches":2,"files":1,"dirs":2,"errors":0}`. The generation becomes queryable only after this message is accepted. A reader that encounters a partially received generation continues to select the highest completed one.

### How the tuple becomes a row

SQLite's `jsonb_each` exposes elements of an array as rows of a virtual table. When the element is itself an array, its value is available in SQLite's binary JSON representation. The receiver extracts positions with constant JSON paths. That avoids building an application-specific native module in Slop. We verified the function on both the Node test runtime and the actual Slop driver. The latter reported SQLite 3.53.4. A working Node test alone would have said nothing about which functions were linked into the server.

The simplified statement below illustrates the projection for files. It omits the validation predicates to show the correspondence between wire and stored columns. Production code generates those predicates from a fixed column list when the module loads.

```sql
INSERT INTO fs_entries
  (gen, path, parent, name, ext, size, alloc, mtime, nlink, kind)
SELECT ?,
       parent || '/' || name,
       parent, name, ext, size, alloc, mtime, nlink, 'file'
FROM (
  SELECT json_extract(value, '$[0]') AS parent,
         json_extract(value, '$[1]') AS name,
         json_extract(value, '$[2]') AS ext,
         json_extract(value, '$[3]') AS size,
         json_extract(value, '$[4]') AS alloc,
         json_extract(value, '$[5]') AS mtime,
         json_extract(value, '$[6]') AS nlink
  FROM jsonb_each(?, '$.rows')
  WHERE type = 'array' AND json_array_length(value) = 7
)
```

The generation comes from the authenticated upload lookup. The request can supply neither a destination table nor a SQL expression. The route registry is static. The file route writes a constant kind, and the error route permits only the category `inaccessible`. The supported domain consists of full inventories with clean virtual paths beneath `/demo`, UTF-8 names, regular files, directory summaries and normalized errors. The scanner uses literal UTF-8 for supplementary characters. It never sends file contents.

Structural validation still matters when a client is authenticated. A bug in an authorized collector can otherwise store a parent that points outside the virtual root, or insert a directory with an impossible depth. An authorized client can also deliberately lie about the size of a file. Without visiting the filesystem the receiver cannot prove that a submitted measurement is true. It can establish that a row has the promised shape and that related counters agree.

- A non-root parent must be `/demo` or start with `/demo/`. Empty segments, trailing slashes, dot segments, parent segments and NUL are rejected. A basename must be one nonempty component.
- A directory with a null parent must be the root. For another directory the depth must equal the number of slash characters in its parent. This can be computed as the difference between the length of the original string and its length after removing slashes.
- Numeric fields must have JSON integer type and fall within the exact integer range the JavaScript API supports. Modification times may be negative. A file must have at least one link.
- The extension is metadata supplied by the collector. The receiver checks its type and excludes separators, dots and NUL. It does not recompute the Unicode case conversion.
- Coverage value 1 indicates a covered directory. Value 2 indicates a partial result. Exclusions can cause a partial result even when there are no explicit errors.

A type check on the original JSON value matters. Extracting JSON `true` into SQL can yield the integer 1. Checking only whether the extracted link count is positive would accept a boolean. The predicate on `json_type` preserves the distinction. The test suite includes a boolean, a string containing digits, a fraction, an unsafe integer and a negative allocation.

Another small test exposed an encoding detail. The local SQLite probe produced the bytes `EDA080` for an escaped isolated high surrogate. That value is outside the supported filename domain. The actor rejects surrogate escape sequences in the batch representation. A literal filename containing the six characters backslash, u, d, 8, 0 and 0 remains valid. Escaped backslashes must be distinguished from escapes that introduce code units.

## 5. Make validation failure transactional

Consider a batch of 204 rows whose last parent is `/demo/..`. A statement that filters out bad rows can still insert the first 203. If the receiver then acknowledges the batch, the publisher cannot distinguish a missing row from a successful import. The handler therefore checks two independent counts during the same transaction.

The envelope statement obtains the array length. The insert reports how many rows it actually affected. Equality is required before the actor records a receipt or advances the cursor. An SQL constraint violation also ends the turn. The following pseudocode shows the order of operations, including the distinct treatment of a duplicate delivery.

```text
authorize source and look up upload
read batch number and input count from the bound body
digest = SHA256(route + newline + original body)

if batch is earlier than next
    require the receipt for this batch to match digest
    return current progress

require batch equals next and upload is running
insert the rows that satisfy every predicate
require changed row count equals input count
record the receipt
advance the sequence and the row counters
return progress
```

The count check works because Slop's store begins a write transaction before running the handler. In `pkg/store/turn.go` the store executes `BEGIN IMMEDIATE` and rolls back if the turn returns an error. The actor uses `ctx.fail` on a mismatch. A port that ran the insert in autocommit mode and checked its result afterward would persist the valid prefix. The application's transaction model is a prerequisite for this implementation.

```mermaid
sequenceDiagram
    participant P as Publisher
    participant A as Actor
    participant D as SQLite
    P->>A: Batch 0 with one invalid parent
    A->>D: Insert matching tuples
    D-->>A: Fewer changes than inputs
    A->>D: Roll back turn
    A-->>P: Reject batch
    P->>A: Original valid batch 0
    A->>D: Insert all tuples and record receipt
    A->>D: Commit turn
    A-->>P: Progress with next equal to 1
    P->>A: Repeat original batch 0
    A->>D: Read stored digest
    A-->>P: Same progress
```

The mounted test exercises the first failure against a real Slop instance. It creates a temporary tree, collects its archive, changes the last file's parent and publishes the altered data. It verifies rejection and an empty current generation. It then restores the original bytes and replays the same ID twice. A valid prefix left behind by the first failure would collide with the file table's primary key on retry. The successful replay gives stronger evidence than an empty current generation alone. An unpublished generation can legitimately contain many rows.

The first attempt at this test failed before reaching Slop. The fixture writer had joined records with the characters backslash and n. The Go replay client reported `invalid archive record`. Replacing the delimiter with a newline made the request reach the intended validation point. The test now requires an HTTP rejection so a local parse failure cannot count as proof of rollback.

### Acknowledgement loss and publication

A publisher that loses a response cannot tell whether the transaction committed. The receipt stores the batch number and a digest of the route and original body. A replay of exactly the same data returns the recorded progress. Changing the route or the serialized bytes changes the digest. An application that parses an old archive and rewrites equivalent JSON with different whitespace can therefore break replay.

This also explains the deployment rule. A version 1 upload already has receipts for version 1 object arrays. Version 2 sends tuples. Replacing the running receiver halfway through the old import would leave the old uploader sending an unsupported row shape. Re-encoding committed batches under the same ID would change their digests. We left the active receiver and its publisher together. The new protocol requires a matching scanner and receiver for a fresh scan. Existing completed rows keep the same SQLite layout.

The final manifest must match the accepted counts. The root must report the same number of files, and its descendant count plus one must equal the number of directory rows. If any error records were accepted, the root must indicate partial coverage. Completion changes the generation state. Queries select the highest completed generation, so a late completion of an older upload cannot make the default query go backward.

## 6. Measure a complete receiver transaction

The earlier stage timings identified a source of cost. They cannot tell us how much SQL validation costs on disk. The second experiment therefore used fresh SQLite databases in temporary private directories, enabled write-ahead logging and ran both implementations with the Slop checkout's Goja and SQLite dependencies. It started from the same 43 file batches. Preparing the two encodings happened before the timer started.

The benchmark runs the actual `POST /api/scans/:id/files` handler. A small Go facade supplies `sql.one` and `sql.run` on a database transaction. It implements the hash operation with Go SHA-256. The harness creates the generation and upload once, so the measurement concerns repeated file ingestion. It begins a transaction for each request, invokes the handler, and commits. There is no HTTP server in this benchmark. It omits Slop's request dispatch, token middleware, store change tracking, scanner work and archive replay. The live smoke test covers those integration points separately.

For a fair comparison we changed one additional factor deliberately. In the third variant we dropped the four secondary file indexes on an empty database, leaving the primary key intact. After inserting the data we recreated those four indexes and counted the rebuild in elapsed time. The timer stopped before the output comparison. We then read the nine file columns in insertion order and computed a digest for each database. All three digests matched in each run.

| Execution order | Receiver | Load in seconds | Rebuild in seconds | Total in seconds |
|---|---|---:|---:|---:|
| First, 1 | Original objects | 15.019 | 0 | 15.019 |
| First, 2 | Tuples, indexes maintained | 6.857 | 0 | 6.857 |
| First, 3 | Tuples, indexes deferred | 4.215 | 0.782 | 4.997 |
| Reverse, 1 | Tuples, indexes deferred | 3.171 | 1.007 | 4.178 |
| Reverse, 2 | Tuples, indexes maintained | 7.717 | 0 | 7.717 |
| Reverse, 3 | Original objects | 22.408 | 0 | 22.408 |

The first comparison gives `15.019 / 6.857 = 2.19`. The second gives `22.408 / 7.717 = 2.90`. These ratios apply to the timed receiver operation. The machine was importing a real home inventory during both runs, and the second sequence overlapped a smoke test. Reversing the order exposed substantial variation. Two observations do not supply a reliable distribution, a confidence interval or a throughput guarantee.

Wire size changed from 45,083,107 to 38,747,155 bytes for the same records, a reduction of 14.1 percent. The experiment kept the original batch boundaries to isolate work per record. A fresh version 2 collector packs by encoded size and could fit more tuples in each request. The benchmark does not credit any reduction in request count.

There are also costs that can grow as the database fills. Our comparison started each variant with empty file indexes. It says little about the cache behavior of an index holding tens of millions of entries. The home import had already accumulated rows from an interrupted scan. Extrapolating the sample throughput to a full machine would ignore both the changing database size and a different mix of file and directory batches.

### Should a running import switch versions?

At one progress check the original importer had accepted 11,812,570 of 25,518,574 rows. An estimate based on recent progress put the remaining time near 23 minutes. A restart would have to recover the time spent on rows already accepted and pay for a new scan. The decision can be stated as a simple inequality. Let `C` be the time to collect a new archive, `T` the expected duration of a complete old import, `s` the speedup for a complete new import and `f` the accepted fraction. Under a constant-rate approximation, restarting saves time only when `C + T/s < (1 - f) T`.

With `C` near five minutes and `T` near 42 minutes, a restart at 46 percent completion would require an end-to-end speedup greater than about 2.38. The two isolated receiver ratios fall on opposite sides of that value. Neither includes every phase of the upload. Continuing the active job retained its progress and avoided collecting a different filesystem state. A fresh version 2 run is a separate measurement.

### Why retain indexes when building them afterward was faster?

A secondary index is a separate ordered structure that SQLite maintains as rows change. Building one in bulk after loading a new table can avoid much of the incremental work. That alternative won both trials, including the time spent creating all four indexes. It deserves consideration when a database belongs to one disposable snapshot.

The workbench stores multiple generations in the same tables. Its indexes begin with `gen`, which groups entries for efficient lookup within a generation. Dropping an index still removes the whole index. A reader asking for the largest files in a previously published generation would lose that access path during the next import. Recreating the index would also process the retained history, which the empty-database benchmark never paid for.

The shipped version therefore maintains the shared indexes. A future design with immutable, separately constructed snapshot databases could build indexes before making a snapshot visible. It would also need a mechanism for registering the finished database with Slop, controlling access, selecting a snapshot and retiring old files. The current importer needs none of that infrastructure. The measured difference justifies further work on storage layout before introducing that additional lifecycle.

## 7. Account for every key and index

A table's primary key expresses which records must be unique. A secondary index provides another way to find the records. When evaluating an index, write down a concrete query it serves and the size of the key stored for every insertion. Both are needed to decide whether its read benefit justifies its write cost.

The private importer stores each regular file in `fs_entries`, an ordinary SQLite rowid table. Its composite primary key is enforced through a separate unique index. There are four explicit secondary indexes. The cost of a file therefore includes the table record, the unique index entry and four more index entries. This count describes logical structures. It does not imply six physical writes for every row, because many changes share cached database pages.

| Structure in the current schema | Purpose and limitation |
|---|---|
| `fs_gen(gen)` | One row per generation. State determines visibility. |
| `fs_entries(gen,path)` | Unique path per generation. Supports exact file lookup and path ranges. |
| `fs_entries_parent(gen,parent)` | Lists direct children of one directory. The parent string is repeated for all siblings. |
| `fs_entries_size(gen,size DESC)` | Supports the default largest-files order by apparent size. It does not give allocated-size order. |
| `fs_entries_ext(gen,ext)` | Supports extension filters and may help grouping. Aggregating bytes still requires reading the size values. |
| `fs_entries_link(gen,link_key)` | Earlier accounting used link identity. The private uploader leaves this field null and still pays to maintain the index. |
| `fs_dirs(gen,path)` | Unique directory summary for a virtual path. Also supports subtree ranges. |
| `fs_dirs_parent(gen,parent)` | Lists direct child directories. |
| `fs_dirs_bytes(gen,bytes DESC)` | Supports the default directory order by apparent bytes. |
| `fs_errors(gen,path)` | Associates an inaccessible path with one generation. |
| `uploads(id)` and unique `uploads(gen)` | Identify an upload by public ID and enforce one upload per local generation. |
| `uploads_source(source,gen DESC)` | Finds recent uploads for a selected source. |
| `upload_receipts(gen,batch)` | Enforces one receipt per batch within the generation and finds it on retry. |

These structures have very different cardinalities. Removing the receipts table would save a little over five thousand records in the home example and lose the ability to detect conflicting retries. Changing the layout of a file key affects more than twenty-one million rows. That distinction helps prioritize the investigation.

### What the path index buys

A tree query needs descendants of a directory, including grandchildren at arbitrary depth. A direct child query needs exactly one parent. The current design supports both by storing the full path and the parent. The planner in `ncdu-app/lib/query.js` uses a half-open interval for descendants. For a directory `p` it constructs the lower bound `p + "/"` and the upper bound `p + "0"`. With the current binary ordering, slash immediately precedes the digit zero. Every path starting with `p + "/"` falls inside this interval.

```sql
SELECT path, size, alloc
FROM fs_entries
WHERE gen = ?
  AND (path = ? OR (path >= ? AND path < ?))
ORDER BY size DESC
LIMIT ?
```

For `/demo/a` the bounds are `/demo/a/` and `/demo/a0`. The entry `/demo/a/lib/x` qualifies. The sibling `/demo/ab/x` does not. The explicit equality handles the exact path. A literal underscore or percent sign in a name has no pattern-matching meaning here. The directory activity query uses the same interval to find the oldest and newest file modification times under selected directories.

An index can support a range without supplying the requested order. A path range and a global descending size order require different key sequences. SQLite can choose among its available plans. A schema comparison must check the actual read workload, including small subtrees, large subtrees, exact lookup, immediate children, extension summaries and the most expensive activity queries.

### Measure storage directly

The script `02-layout.cjs` inserted the same 206,052 file records into three in-memory SQLite layouts. They referenced 31,213 distinct immediate parents. We summed `pgsize` by structure using `dbstat`. The original measurement counts the file table and its indexes. Each compact measurement counts the new file structures plus a separate parent dictionary and its unique path index. The comparison excludes directory rollup fields, error records, upload state, WAL space and other application data in every variant. It measures database pages for the file representation.

| Original structure | MiB |
|---|---:|
| File table | 70.85 |
| Unique generation and path index | 40.68 |
| Parent index | 34.75 |
| Extension index | 2.65 |
| Size index | 2.55 |
| Link index | 2.22 |
| **Total** | **153.70** |

The two path indexes alone occupied 75.43 MiB. The obsolete private link index occupied 2.22 MiB. Dropping that index is an obvious candidate, but it cannot explain most of the measured space. The larger opportunity is to represent the directory prefix once and refer to it with an integer.

## 8. A smaller schema and its consequences for queries

A file can be identified by its directory and its basename. A directory dictionary can map a numeric ID to the path needed for display. Under this design, listing a directory requires a lookup of its ID followed by a range scan of file names sharing that ID. The primary key can enforce uniqueness and supply the direct-child access path at the same time.

The following schema describes the storage experiment. It is a candidate for future work. The version 2 importer deployed in the test profile uses the existing tables. The experiment includes only the fields needed to measure the layout.

```sql
CREATE TABLE parents (
  id INTEGER PRIMARY KEY,
  gen INTEGER,
  path TEXT,
  UNIQUE(gen, path)
);

CREATE TABLE files (
  gen INTEGER,
  dir_id INTEGER,
  name TEXT,
  ext TEXT,
  size INTEGER,
  alloc INTEGER,
  mtime INTEGER,
  nlink INTEGER,
  PRIMARY KEY(gen, dir_id, name)
);

CREATE INDEX by_size ON files(gen, size DESC);
CREATE INDEX by_ext ON files(gen, ext);
```

The measurement script assigns a dictionary ID to each distinct parent. It inserts file rows using that ID. Finally, it joins files to parents using both ID and generation and reconstructs every path. Each reconstructed path removes one element from a set of original paths. An unknown path, a duplicate or any remaining item fails the check.

| Layout | Pages in bytes | MiB | Path reconstruction |
|---|---:|---:|---|
| Original files and indexes | 161,165,312 | 153.70 | Stored directly |
| Integer directory ID, ordinary file table and parent dictionary | 32,391,168 | 30.89 | All paths matched |
| Integer directory ID, `WITHOUT ROWID` file table and parent dictionary | 34,091,008 | 32.51 | All paths matched |

The ordinary compact layout used about 80 percent less space on this sample. The reduction combines several changes. It removes repeated full paths, eliminates a separate parent index, drops unused fields and the link index, and adds a dictionary. The experiment did not isolate each change. It also did not measure a complete database or show that imports will be five times faster.

The `WITHOUT ROWID` result is instructive. Its file table held the records under the composite primary key and eliminated a separate unique index. Its two secondary indexes grew to approximately 6.6 and 6.5 MiB each. In the ordinary layout the corresponding indexes occupied about 2.65 and 2.55 MiB. In the clustered layout, a secondary entry needs to identify the record through its composite key, including the basename. The measured increase in secondary index space outweighed the saved primary index. For this combination of keys the ordinary table was smaller.

### How the workbench would find a file

A direct lookup begins with the directory path supplied by the UI. The parent dictionary finds the matching generation and directory. The composite file key then finds the basename. The query can return the same virtual path that existing JavaScript code expects.

```sql
SELECT p.path || '/' || f.name AS path, f.size, f.alloc
FROM parents AS p
JOIN files AS f ON f.gen = p.gen AND f.dir_id = p.id
WHERE p.gen = ? AND p.path = ? AND f.name = ?
```

For a subtree query, select the matching parent directory and descendants using the same path interval, then join those IDs to files. For a global largest-files query, select the ordered and limited file rows first when the filter permits it, and reconstruct the paths of the returned page. A caller filtering on the full path needs the filter to take effect before applying the limit. Pushing a limit too early can change the answer.

```mermaid
flowchart LR
    A[Virtual directory path] --> B[Unique generation and path lookup]
    B --> C[Directory ID]
    C --> D[Files ordered by generation, directory ID, name]
    D --> E[Selected rows]
    E --> F[Reconstructed path for the JS API]
    style C fill:#d5edff,color:#212121
```

The experiment preassigned all directory IDs in memory. An actual importer has to solve that problem while receiving batches. The current scanner emits regular files during traversal and final directory totals afterward. One design assigns a generation-local directory number at discovery, emits the directory identity before its files, and fills in its totals during rollup. A simpler alternative keeps the current wire format and resolves distinct parents in SQLite during import. The latter preserves the sender contract but adds dictionary operations that must be measured.

A production schema would also require non-null keys and an enforced parent relationship within the generation. It would have to represent empty directories, partial subtrees, error rows and root identity. The in-memory dictionary includes only parents of regular files. That is sufficient to measure path storage. It cannot stand in for a complete directory inventory.

### Time to first useful result

The installed `ncdu` 1.19 program can scan a directory and open its interactive browser using the collected tree. Its manual also describes an optional export mode. Our application writes an archive and builds a persistent, queryable, multi-generation SQLite index before making the generation visible. We did not time the installed utility against the same tree. Its default interaction and our current publication protocol ask the user to wait for different amounts of work.

For a user who wants to browse directory totals, a more useful first milestone would be a complete directory inventory. A future publisher could send directory summaries first. After checking the summary manifest, the workbench could show the tree while clearly indicating that file search is incomplete. A query for the largest files must then wait for the file phase or explicitly select an earlier completed generation. Returning a partial ranking as a complete answer would be wrong.

That proposal changes the visibility model. It would require separate readiness information for summaries and files, clear source and generation labels in the UI, and tests for a late or failed file phase. The present design has one publication state and therefore one simple promise to a caller. Every query on a completed upload sees a finished inventory, with any scan exclusions or access errors explicitly recorded.

## 9. Reproduce the results

There are three distinct tests to run. The scanner tests establish what a tuple means. The actor and mounted tests establish whether invalid input can become visible. The timing and layout experiments answer performance questions. Mixing them into one test makes it difficult to understand a failure and encourages drawing timing conclusions from a small correctness fixture.

The checkout used for the measurements is `/home/manuel/code/wesen/2026-12-13--ncdu-agent`. The Slop module is `/home/manuel/code/wesen/slop-worktrees/ncdu-hostfs` at `078e3468`. The directory name predates removal of the host filesystem module. The application revision for the comparison was `a2b54d7`. NCDU-009 contains the report, diary and both benchmark programs.

### Check the collector and the receiver

The collector depends on Linux path confinement. Use an ordinary account for the mounted smoke test so its unreadable-directory fixture actually denies access. The smoke script creates a temporary named Slop profile and a disposable scan tree. It obtains a real delegate, tests a credential scoped to a different source, submits a malformed batch, replays the correct archive, queries the result and restarts the service. It also checks agent and workbench interactions in the staged page.

```sh
repo=/home/manuel/code/wesen/2026-12-13--ncdu-agent
cd "$repo/disk-scan"
go build ./...
go test -race ./...
go vet ./...

cd "$repo/ncdu-app"
pnpm test

cd "$repo/private-app"
pnpm install --frozen-lockfile
python3 smoke.py
```

The qualification run passed the scanner race tests, build and vet, 69 JavaScript tests and the mounted smoke test. This is evidence for the tested package versions. The receiver uses a SQLite function that must exist in the linked server driver, so test that driver before attributing a deployment failure to JavaScript. A short diagnostic query is `SELECT json_extract(value,'$[0]') FROM jsonb_each('[[3]]')`. The expected result is 3.

For a manual scan, choose an approved directory and a new private archive path outside that directory. Start a dedicated profile using the launcher instructions in `private-app/README.md`. The `publisher` command prints the API URL and path to the protected token file. Keep the token value out of the shell command, logs and reports.

```sh
cd "$repo/disk-scan"
go run ./cmd/disk-scan /srv/projects --source laptop \
  --exclude private --archive /var/tmp/my-scan/projects.ndjson
go run ./cmd/disk-scan --replay /var/tmp/my-scan/projects.ndjson \
  --publish http://apps.localhost:18320/ncdu/api \
  --token-file "$repo/private-app/state/publisher-laptop.token"
```

After completion, a useful verification begins at the user-facing API. Listing snapshots tests publication. Selecting a generation tests that the source and generation survived query serialization. A small query on that generation tests the table and index path that a real workbench view uses.

```js
const versions = await fx.snapshots()
const chosen = versions.find(v => v.source === "laptop")
if (!chosen) throw new Error("No completed laptop upload")
return await source("laptop").at(chosen.gen).files().top(5).run()
```

A successful query on a different source would not verify the intended upload. An empty result can be legitimate for an empty tree. In that case also check that the root exists and reports zero files. A partial result requires inspecting the coverage field and error list before drawing conclusions about reclaimable space.

### Repeat the performance and layout experiments

The comparison scripts require an archived version 1 inventory with the original file fields. They do not create a conversion path in the application. The original receiver comes from the local Git object `99dc462:ncdu-app/lib/ingest.js`. If that object is missing, restore the benchmark source revision before running the comparison. A different archive changes the record count, distribution of paths, extension frequencies and dictionary size. The numerical results above refer to the same first 43 file batches in both experiments.

```sh
ticket="$repo/ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots"
archive=/path/to/private-version-1.ndjson
cd /home/manuel/code/wesen/slop-worktrees/ncdu-hostfs
go run -tags sqlite_fts5 "$ticket/scripts/01-compare.go" "$repo" "$archive"
go run -tags sqlite_fts5 "$ticket/scripts/01-compare.go" "$repo" "$archive" reverse
node "$ticket/scripts/02-layout.cjs" "$archive"
```

The Go program prints only aggregate times, counts and the outcome of the column comparison. Its temporary databases contain real paths while it runs. Execute it on a trusted machine with private temporary storage. The layout program uses in-memory databases and prints structure sizes. The reports contain neither raw archive rows nor real filenames from the measured tree.

Before claiming a full deployment improvement, repeat the experiment with a retained database of representative size and record per-batch elapsed time as the index grows. Compare query latency for direct children, a small subtree, a large subtree, an extension group, a global top list and directory activity. Measure the maximum time for a reader during publication. Record collection, archive replay, insertion, finalization and time to the first useful workbench view separately. A single total can conceal the cost the user actually experiences.

## 10. Evidence and implementation references

The source for the performance analysis is the local implementation and the two controlled experiments. The initial profile, disk-backed comparison and storage comparison answer different questions. Retaining the scripts alongside their revision identifiers allows a reader to distinguish the observed measurements from the proposed schema.

| Location relative to the application checkout | What to inspect |
|---|---|
| `disk-scan/pkg/walk/root_linux.go` | Root pinning, directory pagination and constrained metadata reads |
| `disk-scan/pkg/inventory/scan.go` | Worker coordination, file and directory tuples, hard-link ownership and rollup |
| `disk-scan/pkg/inventory/archive.go` | Archive version, batch size accounting, durable local output |
| `disk-scan/pkg/inventory/publish.go` | Token file checks, endpoint restrictions, request order and replay |
| `private-app/run.sh` and `private-app/actor.js` | Mount policy, delegate creation, routes and workbench actions |
| `ncdu-app/lib/ingest.js` | Fixed SQL projections, authentication checks, digest receipts and manifest validation |
| `ncdu-app/sql/001_index.sql` and `005_upload.sql` | Stored columns, original indexes, upload counters and receipt keys |
| `ncdu-app/lib/disk.js` and `ncdu-app/lib/query.js` | Generation selection, subtree intervals and ordered queries |
| `ncdu-app/test/disk.test.js` and `private-app/smoke.py` | Transaction rollback, malformed records, retry and mounted application tests |
| `ttmp/2026/12/12/NCDU-008--standalone-disk-scanner-and-authenticated-snapshot-ingestion/scripts/measure-ingest.go` | Initial stage timings. Use the version 1 checkout at `99dc462` for its source markers. |
| `ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots/scripts/01-compare.go` | File-backed WAL experiment and output equality check |
| `ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots/scripts/02-layout.cjs` | SQLite page accounting and reconstructed path check |

In the Slop checkout, `pkg/store/turn.go` defines the transaction boundary, `pkg/actor/modules.go` exposes the affected row count, `pkg/doors/pages/apitoken.go` enforces the mount's bearer policy, and `pkg/registry/api.go` defines the request constraints. The local `ncdu(1)` manual for 1.19 describes the separate interactive and export modes used for the comparison of workflows.

The measured improvement came from changing where the representation is constructed and validated. The producer now emits the fields it already knows, the actor enforces upload state once per request, and SQLite processes the row set. The next storage experiment has a distinct objective. It asks whether compact directory identities can reduce repeated path storage while preserving the query times and publication behavior that the workbench depends on.

## 11. Final result on the home inventory

The original combined command finished in 41 minutes 40.593 seconds, measured from process start to the acknowledgement of generation 2. This includes the initial walk, archive write and publication. The archive contained 5,431 data batches. The published snapshot reported 21,830,136 regular file names, 3,688,435 directories and three access errors. Its coverage flag was 2. Completion means that the workbench has the entire submitted inventory. Coverage remains partial because some paths were excluded or inaccessible.

The verification job checked the published counts and ran a one-row file query pinned to the home source and generation 2. We then deployed the version 2 receiver to the home profile and repeated the checks. The same generation, counts, coverage and pinned query remained available. The default profile also retained its original generation of 1,149,092 files. This establishes that the new receiver reads the existing stored representation. The full run was a version 1 measurement. A full-size version 2 ingestion time still requires a new measurement.
