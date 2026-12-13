---
Title: What a directory ID costs in SQLite
Ticket: NCDU-009
Status: complete
Topics:
    - disk-usage
    - slop
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/lib/query.js
      Note: Production planner
    - Path: repo://ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots/scripts/02-layout.cjs
      Note: Storage layouts
    - Path: repo://ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots/scripts/03-queries.cjs
      Note: Query workload and result comparison
    - Path: repo://ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots/sources/query-plans.txt
      Note: Captured medians and execution plans
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-13T06:44:35.908280189-05:00
WhatFor: ""
WhenToUse: ""
---

# What a directory ID costs in SQLite

A directory query that took 0.430 milliseconds with full paths took 124.451 milliseconds after we replaced each file's parent path with an integer. The new tables occupied one fifth of the space. The query returned exactly the same count and allocation sum. How could the smaller database take almost 290 times as long to answer the same question?

The answer was visible in one line of SQLite's query plan. The database was searching an index ordered by file size to find the contents of a directory. Every file in the generation was a candidate. Once we expressed the lookup as two disjoint searches of the directory index, the same compact database answered in 0.407 milliseconds.

This is a follow-up to [[PROJECT REPORT - NCDU-009 - Profiling a disk snapshot importer from Goja to SQLite]]. That investigation followed the cost of writing an inventory. This one asks what happens to the reader after we reorganize the stored data. We use three layouts of the same 206,052 file records, execute six workbench operations, and examine how the plans change when SQLite has statistics about the data.

> [!summary]
> The ordinary table with integer directory IDs is the best candidate for the next prototype. It used 30.89 MiB for the measured structures, compared with 153.70 MiB for the current layout. It also supported fast browsing, subtree aggregation and global rankings once each query started from the appropriate index. These are in-memory experiments. The live workbench retains its full-path schema.

## 1. Start with a question the workbench must answer

The disk workbench has a directory browser, a JavaScript query API and an agent that can save a query in a tile. All three refer to files by virtual path. A user may ask for the immediate contents of `/demo/src`, the largest files anywhere below it, or the most recent modification under each of its child directories. Each request supplies the same string. Each requires a different set of rows.

Consider a small inventory. We will use it to distinguish directory membership from path ordering. The byte figures are illustrative.

| File path | Apparent bytes | Allocated bytes |
|---|---:|---:|
| `/demo/src/a.go` | 80 | 4,096 |
| `/demo/src/lib/b.go` | 100 | 4,096 |
| `/demo/src/lib/c.go` | 300 | 4,096 |
| `/demo/src-old/d.go` | 500 | 4,096 |
| `/demo/src2/e.go` | 700 | 4,096 |

Listing the regular files immediately inside `/demo/src` returns one name. A recursive query returns three names and 12,288 allocated bytes. A global query for the largest file returns `e.go`. Sorting globally and then filtering the first result for membership in `src` would yield an empty list, although the largest qualifying file is `c.go`.

A database implementation must preserve these distinctions when moving filters and limits. It must also isolate generations. A generation is one snapshot of a filesystem. A path can refer to a different file or disappear in a later generation. Uniqueness within a scan and the ability to compare scans are both consequences of retaining the generation in the key.

The benchmark uses `sum(alloc)` over file names to compare equivalent row sets. This is deliberately a file query. A directory's published allocation total has different semantics. The scanner charges a multiply linked file to one name when rolling up directory totals. Adding the allocation from every matching file row can count that storage repeatedly. For the UI's already computed directory total, read the summary.

## 2. The existing schema pays for a useful ordering

The current table stores the full path, its parent and the basename. In `ncdu-app/sql/001_index.sql` the key is `PRIMARY KEY (gen, path)`. SQLite stores the ordinary rowid table and a separate unique index for that composite key. Four additional indexes support other access patterns.

| Key | Operation it can accelerate | What remains to do |
|---|---|---|
| `(gen, path)` | Look up one path or find a contiguous path interval | Read metadata from the file record |
| `(gen, parent)` | Find immediate children | Sort by basename if the caller requires that order |
| `(gen, size DESC)` | Find files in decreasing apparent size | Apply other filters and break ties if required |
| `(gen, ext)` | Find one extension or visit extension groups together | Read each file's size for a sum |
| `(gen, link_key)` | Find names for one link identity | The current private uploader leaves this field null |

There are other keys outside the file table. The directory table has its own unique path key, parent index and descending apparent-byte index. The receipt table uses a generation and batch number to distinguish an exact retry from conflicting input. These structures solve different problems. A redesign of file storage does not require changing the receipt protocol.

The full path index provides an especially efficient way to find descendants. With the current binary ordering, the slash character is immediately followed by the digit zero. If `p` is a directory path, the interval from `p + "/"` inclusive to `p + "0"` exclusive contains every file path that begins with `p + "/"`. The upper bound replaces the separator after the directory prefix. It leaves every earlier character untouched.

```sql
SELECT count(*) AS n, sum(alloc) AS total
FROM fs_entries
WHERE gen = ?
  AND path >= ?
  AND path < ?
```

For `/demo/src` the bounds are `/demo/src/` and `/demo/src0`. The hyphen in `src-old` sorts before the slash. The digit two in `src2` sorts after the upper bound. Neither sibling qualifies. A name containing an underscore or percent sign needs no special handling because the query compares strings directly.

This example concerns a directory argument and regular files below it. The application's general `tree(path)` query also supports an exact file path. Its planner in `ncdu-app/lib/query.js` includes the equality case. A replacement for that planner must retain exact file lookup even if the directory benchmark can omit it.

### Where the space went

The earlier storage experiment summed the page sizes reported by `dbstat` for the file table and its associated indexes. The file records took 70.85 MiB, the unique path index took 40.68 MiB, and the parent index took 34.75 MiB. Together those last two structures occupied more space than the records themselves. The other three indexes together used about 7.42 MiB.

A long common prefix occurs in the stored file path, in the stored parent, and again in two indexes. Shortening that prefix in any one place helps. Representing the parent once changes several structures at the same time. It also removes the ordering on complete file paths that made the preceding query straightforward.

## 3. Represent directory membership explicitly

In the compact representation, a dictionary maps the pair `(generation, directory path)` to a numeric ID. Each file stores its parent ID and basename. A single composite file key enforces that a name occurs once in a directory and supports listing that directory in name order.

```mermaid
flowchart LR
    P["/demo/src"] --> A["Parent 17"]
    Q["/demo/src/lib"] --> B["Parent 23"]
    A --> C["17, a.go"]
    B --> D["23, b.go"]
    B --> E["23, c.go"]
    style A fill:#dceaff,color:#18283a
    style B fill:#dceaff,color:#18283a
```

The numbers in the diagram identify directories. They have no path-ordering property. A worker can discover an unrelated directory between `src` and `src/lib`. Testing for an ID between 17 and 23 would therefore be incorrect. The dictionary's path index retains the ordering needed to find descendant directories.

The following definitions are the ordinary compact variant in the experiment. They intentionally isolate file storage. The fixture creates the dictionary before inserting files. A production design would need constrained references between parents and files, coverage information, empty directories and an ingestion protocol for identities that arrive before the final directory totals.

```sql
CREATE TABLE parents (
    id   INTEGER PRIMARY KEY,
    gen  INTEGER,
    path TEXT,
    UNIQUE (gen, path)
);

CREATE TABLE files (
    gen    INTEGER,
    dir_id INTEGER,
    name   TEXT,
    ext    TEXT,
    size   INTEGER,
    alloc  INTEGER,
    mtime  INTEGER,
    nlink  INTEGER,
    PRIMARY KEY (gen, dir_id, name)
);

CREATE INDEX by_size ON files(gen, size DESC);
CREATE INDEX by_ext ON files(gen, ext);
```

We created a second compact variant by appending `WITHOUT ROWID` to the file table declaration. Its records are stored under the composite primary key. Files from the same directory are then adjacent in the table's key order. The ordinary version has a separate unique index whose entries identify rows by their integer rowid. In that layout the file records themselves need not be adjacent in directory order.

| Layout | File structures including any parent dictionary | Change from original |
|---|---:|---:|
| Full paths | 153.70 MiB | Baseline |
| Directory IDs, ordinary table | 30.89 MiB | 79.9% smaller |
| Directory IDs, `WITHOUT ROWID` | 32.51 MiB | 78.8% smaller |

The clustered file table eliminates the separate unique index, yet the overall representation is slightly larger. Its secondary index entries need the composite key to identify a row. On this sample, the two secondary indexes together occupied about 13.12 MiB in the clustered variant and 5.20 MiB in the ordinary variant. Changing a primary key changes the representation of other indexes as well.

The storage figures exclude directory summaries, application state and the write-ahead log. The dictionary includes the 31,213 distinct parents of sampled files. A directory with no direct files creates no dictionary entry in this experiment. These measurements establish what it costs to represent this set of file names.

## 4. Construct a comparison that detects wrong answers

The fixture uses the first 43 file batches from the original home archive. That choice reproduces the sample in the importer study. It also limits what we can infer. Traversal order influences which projects and path depths appear early. The rows form a reproducible sample of real names, without the statistical properties of a random sample of the whole machine.

We chose six operations that exercise different parts of the key structure. The direct-child listing uses the parent with the most file names. The selective subtree uses the directory with a sampled descendant count closest to one percent of the input. That choice contrasts a narrow request with a root query that must account for every file.

| Operation | Input selection | Checked result |
|---|---|---|
| Point lookup | File at the midpoint of the input | Full path, size, allocation and mtime |
| Direct listing | Parent with 3,472 children | All projected rows in basename order |
| Largest files | Entire generation | Ten rows by descending size, then full path |
| Extension groups | Entire generation | 340 groups with name counts and size sums |
| Selective subtree | 2,141 matching names | Count and allocation sum |
| Root subtree | 206,052 matching names | Count and allocation sum |

The program constructs each database in memory using Node's `node:sqlite`. The runtime reported SQLite 3.53.1. This differs from the Slop driver's 3.53.4 in the earlier importer study. Each statement is prepared before timing and executed once to compare its output with the baseline. The harness serializes those results for comparison outside the timed interval. A different result aborts the run.

The output checks have distinct strengths. The directory listing compares every returned row, including its order. The subtree check compares two aggregate values. Different row sets can in principle have the same count and sum. The storage experiment independently reconstructed every path in the entire fixture, but that check alone does not prove all possible subtree predicates. A production test should compare exact membership on deliberately difficult path sets as well.

For a short query, timing one execution would give a large role to the timer itself. We repeat each prepared statement for at least one millisecond per window and divide elapsed time by the number of calls. A slow statement generally runs once per window. The reported number is the median of nine such windows, which prevents up to four exceptionally long windows from determining the result. It is a descriptive statistic for this process. It is not a tail-latency estimate.

```text
for each database layout
    insert the same file records
    optionally collect planner statistics
    for each operation and SQL formulation
        prepare statement
        record EXPLAIN QUERY PLAN
        compare output with the full-path reference
        repeat for nine measurement windows
            execute and materialize results until at least 1 ms has elapsed
            record elapsed time divided by execution count
        report the median
```

The measurements include the SQLite call and JavaScript materialization of the result rows. Returning 3,472 names costs more work at that boundary than returning a single sum. The comparison that matters is between implementations of the same operation. The harness excludes the Goja actor, authentication, HTTP transfer, durable writes and rendering.

## 5. Diagnose a subtree query that starts with the wrong table

Under the compact schema, a file belongs below directory `p` if its immediate parent equals `p` or its parent is a descendant of `p`. The equality term matters. Without it, the file `/demo/src/a.go` disappears from the answer, while both files inside `/demo/src/lib` remain.

A direct translation of that rule into SQL produces a join with a disjunction. In the following examples, `?1` is the generation, `?2` is the requested directory, and `?3` and `?4` are the lower and upper bounds on descendant directory paths. The harness uses a fixed generation of 1 and binds only the path arguments.

```sql
SELECT count(*) AS n, sum(f.alloc) AS total
FROM parents AS p
JOIN files AS f ON f.gen = p.gen AND f.dir_id = p.id
WHERE f.gen = ?1
  AND (p.path = ?2 OR (p.path >= ?3 AND p.path < ?4))
```

The ordinary compact table answered the selective query in 124.451 ms. Reading the SQL from top to bottom might suggest that SQLite first locates relevant parents. The plan recorded before collecting statistics showed a different order.

```text
SEARCH f USING INDEX by_size (gen=?)
SEARCH p USING INTEGER PRIMARY KEY (rowid=?)
```

The first line tells us which table SQLite visits first, which index it chose and which part of the key restricts the search. The index contains generation and descending size. Only generation occurs in the search constraint. This database has one generation. The index therefore admits all 206,052 files. SQLite can find each corresponding parent cheaply by ID, but the path predicate only becomes applicable once it has found the parent.

The word `SEARCH` can be misleading if read by itself. A search on a key shared by every row in a fixture can require almost the entire table's worth of work. Read the columns inside the parentheses. Here the operation needed to select about one percent of the files, and the first access restricted it to one hundred percent.

### Change one decision at a time

We first changed the join to `parents p CROSS JOIN files f` and put the relationship in the `WHERE` clause. In the observed plan this made the parent dictionary the outer loop. The selective query dropped to 3.387 ms. The remaining plan explained why this was still slower than the original path range.

```text
SEARCH p USING COVERING INDEX sqlite_autoindex_parents_1 (gen=?)
SEARCH f USING INDEX sqlite_autoindex_files_1 (gen=? AND dir_id=?)
```

The second search now uses both generation and directory ID. Each matching parent can retrieve its children efficiently. The first search is still constrained only by generation. SQLite visits the parent keys of the generation to test which ones qualify. The dictionary is smaller than the set of files, but only a fraction of its 31,213 entries belongs to the requested subtree.

We can express the required parent set as two disjoint searches. The first finds the requested path. The second finds descendants with the slash interval. The path itself sorts before the interval's lower bound, so the two sets cannot intersect. This supplies a reason to use `UNION ALL` without any duplicate elimination.

```sql
SELECT count(*) AS n, sum(f.alloc) AS total
FROM (
    SELECT id FROM parents
    WHERE gen = ?1 AND path = ?2

    UNION ALL

    SELECT id FROM parents
    WHERE gen = ?1 AND path >= ?3 AND path < ?4
) AS d
CROSS JOIN files AS f
WHERE f.gen = ?1 AND f.dir_id = d.id
```

The resulting plan shows an exact lookup on `(gen, path)`, a range lookup on the same index, and a lookup on `(gen, dir_id)` for each returned directory. The plan includes `SCAN d`. Here `d` is the result of the two constrained searches. Scanning it is precisely what we want.

```mermaid
flowchart TD
    A[Requested directory] --> B[Exact dictionary lookup]
    A --> C[Descendant dictionary interval]
    B --> D[UNION ALL of directory IDs]
    C --> D
    D --> E[Search files by generation and directory ID]
    E --> F[Count rows and sum allocation]
    style D fill:#dceaff,color:#18283a
```

The table shows timings before collecting planner statistics. The root request makes a useful control because it matches all the file names. Even a perfectly constrained search must visit the matching records to compute the sum.

| Formulation | Selective subtree, ms | Entire root, ms |
|---|---:|---:|
| Current full-path range | 0.430 | 63.341 |
| Ordinary compact table, default join | 124.451 | 136.412 |
| Ordinary compact table, parents first | 3.387 | 53.326 |
| Ordinary compact table, two searches | 0.407 | 52.004 |
| Clustered compact table, two searches | 0.101 | 23.207 |

The important result is the change in work performed by the compact query. The first two formulations narrowed the candidate set late. The last one selected the relevant dictionary entries through the path index before visiting files. The difference between 0.407 and 0.430 ms is too small to justify a general performance claim. The difference between 124.451 and 0.407 ms, together with the changed plan, identifies a defect in the initial formulation.

## 6. A second experiment with planner statistics

Before committing to an explicit join order, we should test the simpler alternative of providing SQLite with statistics about the populated tables. We verified that `ANALYZE` populated `sqlite_stat1` on a test table and then ran the workload again on freshly constructed copies of all three layouts. Each copy received `ANALYZE` after insertion and before statement preparation.

For the ordinary compact layout the simple subtree join fell from 124.451 ms to 0.460 ms. The new plan contained `MULTI-INDEX OR`. It searched the parent index once for equality and once for the path interval, then searched the files by directory ID. SQLite derived the two-search strategy on its own. The explicit formulation gave 0.434 ms in this run.

Stopping here would have led to an incomplete recommendation. The same statistics changed the plan for the global largest-files query in the opposite direction. That query returns only ten rows. Its natural starting point is a size-ordered file index. Starting from directories makes it difficult to establish which files belong in the top ten until many candidates have been examined.

### Ranking and the cost of reconstructing a name

The benchmark orders by apparent size descending and uses the full path as a deterministic tie breaker. Full paths make two layouts comparable even if their records were inserted or visited in a different order. The workbench's default file ordering uses size alone. The extra order term in this experiment is intentional, and its timing should not be presented as the exact latency of the current UI.

```sql
SELECT p.path || '/' || f.name AS fullpath,
       f.size, f.alloc, f.mtime
FROM parents AS p
JOIN files AS f ON f.gen = p.gen AND f.dir_id = p.id
WHERE f.gen = ?1
ORDER BY f.size DESC, fullpath
LIMIT 10
```

Without statistics the ordinary compact layout searched `by_size`, looked up the parent by integer ID, and used a temporary sort for the last ordering term. The median was 13.52 microseconds. With statistics the plan began with `SCAN p`, searched each directory's files and used a temporary structure for the entire ordering. The median rose to 71.430 milliseconds.

Reversing the join explicitly helped the ordinary compact layout, but its measured time was still 1.263 ms. The plan contained a Bloom filter on the parent table. On the clustered layout that same file-first formulation used `by_ext` with only a generation constraint and took 118.680 ms. Forcing the first table did not force the order in which its records were read.

A different formulation makes the file table the only relation in the outer query. The directory path is the result of a correlated scalar subquery. The lookup uses the current file's parent ID and generation, returning one value for use in the projected full path.

```sql
SELECT (SELECT p.path
        FROM parents AS p
        WHERE p.id = f.dir_id AND p.gen = f.gen)
       || '/' || f.name AS fullpath,
       f.size, f.alloc, f.mtime
FROM files AS f
WHERE f.gen = ?1
ORDER BY f.size DESC, fullpath
LIMIT 10
```

The ordinary compact layout selected `by_size` in both runs with this formulation. The observed medians were 14.39 and 15.51 microseconds. The query still needs to resolve paths for candidates that tie on size. It would be incorrect to promise exactly ten parent lookups. If hundreds of files share the tenth-largest size, any of them could win on the secondary ordering term.

| Largest ten files, milliseconds | Before statistics | After statistics |
|---|---:|---:|
| Full-path table | 0.01369 | 0.01432 |
| Ordinary compact, default join | 0.01352 | 71.43032 |
| Ordinary compact, file-first join | 0.01337 | 1.26255 |
| Ordinary compact, scalar lookup | 0.01439 | 0.01551 |
| Clustered compact, default join | 0.01434 | 46.39188 |
| Clustered compact, file-first join | 0.01437 | 118.67958 |
| Clustered compact, scalar lookup | 62.30980 | 0.01649 |

The clustered layout supplies a counterexample to the claim that a scalar lookup always fixes the ranking query. In the run without statistics, the outer query used the composite primary key restricted only by generation. It then sorted the results. The same SQL with statistics used the descending size index. The result depends on the access path selected for the actual database.

## 7. Select a design using the rest of the workload

The two most dramatic regressions concern subtree selection and ranking. An engineer choosing a layout also needs to account for ordinary browsing. A user selects one row in an inspector, opens a directory containing thousands of entries, or asks the agent to summarize disk usage by extension. These operations use different portions of the schema.

The following results come from the run after `ANALYZE`. The subtree rows use the two-search formulation for compact layouts, and the top-ten row uses the scalar lookup for those layouts. The other three operations use their direct formulations. The preceding tables show the alternatives, including their failures.

| Operation | Full paths | Ordinary directory IDs | Clustered directory IDs |
|---|---:|---:|---:|
| One exact file, µs | 1.96 | 2.34 | 2.32 |
| 3,472 children ordered by name, ms | 2.955 | 2.722 | 1.949 |
| Ten largest files, µs | 14.32 | 15.51 | 16.49 |
| 340 extension groups, ms | 55.663 | 33.878 | 72.917 |
| Selective subtree, ms | 0.477 | 0.434 | 0.104 |
| Root aggregation, ms | 64.860 | 58.959 | 23.164 |

An exact lookup needs two indexed searches under the compact schema. The added cost in this fixture is less than a microsecond. For a directory listing, the compact key `(gen, dir_id, name)` supplies name order within one directory. The original plan searched the parent index and sorted the rows separately. The clustered variant was fastest for this operation and for both subtree aggregates.

Grouping by extension gave a different result. Each plan used its extension index, but the clustered representation took more than twice as long as the ordinary compact representation. The structure sizes provide one plausible contributor. An extension index that identifies records by composite key is larger and requires different record lookups. The timing does not isolate those effects. Establishing the cause would require measurements of page access and execution work for the two variants.

For this application I would prototype the ordinary compact layout first. It was the smallest of the three, handled the grouping query well and gave similar selective subtree and top-ten times in both statistics conditions with the chosen formulations. A workload dominated by directory aggregation could favor the clustered variant. Before selecting it, I would require a stable plan for the largest-files operation under both statistics conditions.

## 8. What implementation would require

The benchmark creates a complete dictionary before inserting files. The actual collector discovers directories concurrently and emits regular files before all directory totals are available. A deployment design has to explain how a file gets a valid directory reference and how the workbench handles a partially received generation.

The simplest design that preserves the present sender is to resolve parent strings during ingestion. For each file batch, the receiver inserts missing parent names into a generation-scoped dictionary and joins the submitted tuples against it. Uniqueness of `(gen, path)` makes a repeated parent unambiguous. The additional dictionary writes and lookups are part of the cost that the current read benchmark excludes.

```text
begin the actor turn
    authenticate the source and check the batch sequence
    validate submitted paths and metadata
    insert missing directory identities for this generation
    resolve each parent to exactly one ID
    insert the files with those IDs
    require the count of inserted files to equal the input count
    record the receipt and advance progress
commit the turn
```

Directory summaries must also create identities for empty directories and directories whose only children are directories. If the implementation obtains IDs exclusively from file rows, it silently loses those directories. A separate summary phase can populate the remaining identities, record partial coverage and verify the root before publication.

An alternative is to assign directory numbers during collection and send identity records before the files that reference them. This reduces lookup work and removes repeated parent strings from the wire. It requires a new protocol and a rule for stable identities across replay. The receiver still needs to validate the submitted parent relationships. We should measure the simpler dictionary approach before taking on that protocol change.

### Protect the meaning of a saved query

A saved tile can contain a source selection, subtree predicate, extension filter, ordering and limit. The application should retain those semantics when changing the SQL generator. Replacing a column reference with a join is only part of that work. The order in which a plan filters, ranks and reconstructs paths can change which rows qualify.

The first acceptance fixture should include a direct child, a nested file, an empty directory, a sibling sharing a textual prefix, names containing percent and underscore characters, and ties at the requested page boundary. Give two generations different files at the same virtual path. Compare exact result sets, row order where specified, group counts and reported coverage. Then interrupt publication and confirm that replay cannot duplicate a file or attach it to another generation.

A second test should retain earlier snapshots on disk and measure the new import while readers query a completed generation. Record collection time, import time, peak database and WAL sizes, first usable directory view and reader latency separately. The in-memory experiment establishes the feasibility of the read path. It leaves those deployment measurements open.

## 9. Reproduce the investigation

The application checkout is `/home/manuel/code/wesen/2026-12-13--ncdu-agent`. The experimental programs and the recorded output are in the NCDU-009 ticket at revision `7bc6ed3`. The programs need an original version 1 archive with at least 43 file batches. A different archive will select different parents and subtree sizes. They print aggregate measurements and query plans without printing the measured filenames.

```sh
cd /home/manuel/code/wesen/2026-12-13--ncdu-agent
ticket=ttmp/2026/12/13/NCDU-009--bulk-sqlite-ingestion-for-disk-snapshots
archive=/path/to/private-version-1.ndjson

node "$ticket/scripts/02-layout.cjs" "$archive"
node "$ticket/scripts/03-queries.cjs" "$archive"
node "$ticket/scripts/03-queries.cjs" "$archive" analyze
```

Read the plan and the timing together. For the subtree query, inspect whether the directory search uses `path` in addition to `gen`. For a top list, identify the first relation, check whether the selected index supplies size order, and distinguish sorting the last order term from sorting the entire result. For each conclusion, check the corresponding query with and without statistics.

| Source in the application checkout | Evidence |
|---|---|
| `ncdu-app/sql/001_index.sql` | File and directory columns, primary keys and secondary indexes |
| `ncdu-app/sql/005_upload.sql` | Upload identity, generation uniqueness, receipts and retirement of walk state |
| `ncdu-app/lib/query.js` | Current source projections, literal path interval, filters, ordering and grouping |
| `ncdu-app/lib/disk.js` | Completed generation selection and subtree activity lookups |
| `ncdu-app/lib/ingest.js` | Version 2 validation, insert projections and progress checks |
| `disk-scan/pkg/inventory/scan.go` | Directory discovery, regular file emission and final accounting |
| NCDU-009 `scripts/02-layout.cjs` | Three physical layouts, page accounting and full path reconstruction |
| NCDU-009 `scripts/03-queries.cjs` | Workload selection, SQL alternatives, result comparisons and median timings |
| NCDU-009 `sources/query-plans.txt` | Captured plan text and timings from both statistics conditions |

The original storage experiment identified the cost of repeating a parent path. The read experiment identified what the repeated path provided in return. It gave SQLite a single ordered key for an entire subtree. A compact representation can recover that operation by selecting the exact parent and its descendants separately. For a global ranking, the efficient direction is reversed. Begin with ordered files and resolve their parent paths as needed. The physical schema and the query generator have to be designed together.
