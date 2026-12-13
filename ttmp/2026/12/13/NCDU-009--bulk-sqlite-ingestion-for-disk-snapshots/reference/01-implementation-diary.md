---
Title: Implementation diary
Ticket: NCDU-009
Status: active
Topics:
    - disk-usage
    - slop
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-13T00:34:27.420631152-05:00
WhatFor: ""
WhenToUse: ""
---

# Implementation diary

## Step 1: Encode the indexed fields in the standalone collector

I started from the 99dc462 profile of 206,052 file records. JavaScript map, parse and stringify accounted for 177 ms per batch in the isolated handler. I kept the active version 1 uploader and its deployed receiver together while developing version 2.

### Prompt Context

**User prompt (verbatim):**

> ok, do it. then  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill).
>  Commit and push the bsidian vault when done (go-go-parc vault).
>
> commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)

**Assistant interpretation:** Encode the indexed fields in the standalone collector.

**Inferred user intent:** Remove repeated interpretation and serialization from bulk imports, measure the result, and share a reproducible account.

### What I did

Created NCDU-009. Probed SQLite in Node and through Slop’s Go driver, then changed disk-scan/pkg/inventory/scan.go, archive.go, publish.go and scan_test.go.

### Why

A tuple stores each path prefix once. Sending full path alongside parent would duplicate most of the input. Fixed column positions avoid repeating field keys on every file.

### What worked

Go SQLite 3.53.4 returned 3 from jsonb_each on [[3]]. Node returned the string and boolean type from the equivalent query. `go fmt ./... && go test -race ./... && go vet ./... && go build ./...` passed in disk-scan.

### What didn't work

No Go failures. SQLite accepted an escaped unpaired surrogate as hex EDA080 in the Node probe. This needs explicit protection in the batch contract.

### What I learned

The standalone command can derive the extension while the original basename is still available. The root has a null parent.

### What was tricky to build

The full path still determines hard link ownership. I kept that accounting separate from wire rows and tested the decoded tuples.

### What warrants a second pair of eyes

Review scanner and actor column order together. Version 2 deliberately requires a fresh archive and matching receiver.

### What should be done in the future

Measure how much of the profile remains in SQLite after removing JS normalization.

### Code review instructions

Inspect file.row and directory.row and run `go test -race ./...`. The next checkpoint implements the receiving side.

### Technical details

Files contain parent, name, extension, size, allocation, mtime and link count. Directory depth counts slashes below /demo. A problem carries path and category.

## Step 2: Execute raw batch validation and insertion in SQLite

Following scanner checkpoint 70a3a04, I replaced the JavaScript row loop. SQL now projects the tuple fields, validates each record, and constructs the virtual path. The existing actor turn protects the batch, receipt and progress updates.

### Prompt Context

**User prompt:** See Step 1.

**Assistant interpretation:** Execute raw batch validation and insertion in SQLite.

**Inferred user intent:** Remove repeated interpretation and serialization from bulk imports, measure the result, and share a reproducible account.

### What I did

Used jsonb_each for typed rows and json_type to distinguish a boolean from an integer. Checked result.changes against the input array length. The scanner supplies extension metadata and directory depth.

### Why

One insert per batch already existed. Removing JSON object allocation and repeated path callbacks addresses the measured overhead without giving publishers direct SQL access.

### What worked

`cd ncdu-app && pnpm test` passed 69 tests. `python3 private-app/smoke.py` exercised Slop’s real module and returned Passed guest denial, source isolation, replay, queries, restart and retained result.

### What didn't work

The first `node --test --test-isolation=none test/disk.test.js` failed with `ReferenceError: tables is not defined`. The route factory still enumerated the removed table map. I changed it to Object.keys(inserts) and reran the tests.

### What I learned

Slop sql.run exposes changes. A filtered row therefore detects an invalid batch in constant extra application work.

### What was tricky to build

SQLite JSON can represent unpaired surrogates. The scanner sends literal UTF-8. The handler rejects surrogate escapes while allowing a literal backslash followed by ud800. Mixed-row rollback tests include this distinction.

### What warrants a second pair of eyes

The count check depends on the whole turn rolling back on failure. SQL field names and predicates are built only from fixed constants.

### What should be done in the future

Compare receiver timings, including secondary index build time. Recheck the mounted actor after adding strict json_valid.

### Code review instructions

Read ncdu-app/lib/ingest.js and test/disk.test.js. Follow check(result.changes === meta.n) before receipt insertion.

### Technical details

Opening and completion still use JSON.parse on small control messages. Each data POST passes the raw text to the envelope and bulk SQL statements. SHA-256 still covers route and exact body.

## Step 3: Measure the same file records and verify mounted rollback

At 887e76e I ran both handlers against disposable file-backed WAL databases in the Slop Go module. The data stayed local. The profile connected to the original home archive continued importing in parallel.

### Prompt Context

**User prompt:** See Step 1.

**Assistant interpretation:** Measure the same file records and verify mounted rollback.

**Inferred user intent:** Remove repeated interpretation and serialization from bulk imports, measure the result, and share a reproducible account.

### What I did

Added scripts/01-compare.go. The harness gets the earlier JS from git show 99dc462, prepares both encodings before timing, runs a transaction per batch and hashes the nine projected columns after each variant. Extended private-app/smoke.py to corrupt the last parent of a real batch and retry.

### Why

Dropping all secondary indexes is only useful if the saved writes exceed their rebuild cost and readers still get the service they need.

### What worked

The 206,052 rows produced identical projections. First run in seconds was 15.019 original, 6.857 new, 4.215 + 0.782 deferred. Reverse order gave 3.171 + 1.007 deferred, 7.717 new, 22.408 original. Real Slop accepted the original archive after the deliberate invalid parent was rejected.

### What didn't work

`python3 private-app/smoke.py` first returned `invalid archive record` from Go. The fixture generator had emitted a literal backslash and n between records. Switched to newline delimiters and reran the complete test successfully.

### What I learned

Deferral won on an empty store. Each index includes all generations. Removing it would affect queries on the already published data and rebuilding would scan history.

### What was tricky to build

Both runs shared the machine with active ingestion. The smoke test also overlapped the second sequence. Retain both absolute times as observations, without extrapolating a speedup for a home scan.

### What warrants a second pair of eyes

The benchmark omits HTTP transport and Slop dispatch. The SQL facade uses fresh Go transactions with the real SQLite driver. It does not model a long-lived store.

### What should be done in the future

Evaluate per-generation index management only if on-disk measurements justify changing the storage lifecycle.

### Code review instructions

Run `go run -tags sqlite_fts5 /absolute/ticket/scripts/01-compare.go /absolute/checkout /private/v1.ndjson` from Slop. Append reverse for the second order. Run the smoke test separately.

### Technical details

43 batches encode 45,083,107 old and 38,747,155 new body bytes. Primary key enforcement stays in all three variants. The timed insert phase excludes archive conversion and output digest computation.

## Step 4: Measure file key storage and publish the full project report

The user asked, “can we reorganize the database schema maybe as well? what are all these keys and indexes”. I treated this as a request to investigate the tradeoffs. I left the production schema unchanged, tested two candidate layouts, and included the result with the receiver measurements from a2b54d7 in the vault.

### Prompt Context

**User prompt:** See Step 1.

**Assistant interpretation:** Measure file key storage and publish the full project report.

**Inferred user intent:** Remove repeated interpretation and serialization from bulk imports, measure the result, and share a reproducible account.

### What I did

Read the table definitions and query compiler together. In scripts/02-layout.cjs I loaded the same 206,052 file records into three in-memory SQLite databases. The compact variants assign IDs to 31,213 distinct parent paths. I used dbstat to sum page sizes and reconstructed every path by joining the compact records.

### Why

A page count distinguishes the cost of the unique path key from the separate parent, extension, size and link indexes. A complete storage change needs a separate test of actual query and publication behavior.

### What worked

The baseline file structures used 161,165,312 bytes, the ordinary compact representation including parent dictionary used 32,391,168 bytes, and the WITHOUT ROWID layout used 34,091,008 bytes. Both compact layouts reconstructed all paths. The full vault body matched the docmgr report and git pushed 04bdde6 to go-go-parc main.

### What didn't work

The escalated run of `node scripts/02-layout.cjs ARCHIVE` received `The automatic permission approval review did not finish before its deadline.` The read-only comparison ran successfully inside the ordinary sandbox. The Node probe had already verified dbstat and WITHOUT ROWID support.

### What I learned

Directory prefixes accounted for most of the tested file representation. Secondary indexes in the clustered variant cost more space. This experiment does not measure whole database size or query latency.

### What was tricky to build

A directory dictionary of immediate file parents cannot replace the directory totals table. The report explains missing empty directories and the ordering problem when files arrive before their directory summaries.

### What warrants a second pair of eyes

The active version 1 home archive is a different protocol. Avoid changing its receiver until the original publication and verifier finish. The idle default workbench was upgraded to app snapshot 17 with 1,149,092 files before and after.

### What should be done in the future

For a later schema decision, measure direct listing and subtree query latency, including pinned generations, on a populated database.

### Code review instructions

Read design-doc/01-profiling-and-redesigning-a-sqlite-snapshot-importer.md. Reproduce the page sizes with `node 02-layout.cjs ARCHIVE`. Inspect go-go-parc commit 04bdde6. No other vault files were added.

### Technical details

The vault note is 50,769 bytes, including frontmatter. I checked the fenced JSON examples, balanced code fences, parsed YAML and verified identical Markdown bodies. docmgr doctor passed.

## Step 5: Verify publication and upgrade the home receiver

I waited until the existing home job had published and the separate verifier had exited successfully. I then installed the version 2 actor and repeated the checks. The original timing and the result of the upgrade are recorded in the report.

### Prompt Context

**User prompt:** See Step 1.

**Assistant interpretation:** Verify publication and upgrade the home receiver.

**Inferred user intent:** Remove repeated interpretation and serialization from bulk imports, measure the result, and share a reproducible account.

### What I did

Checked tmux sessions ncdu-home-scan and ncdu-home-verify. Ran `private-app/run.sh deploy --profile home` after the verification pane exited with status 0.

### Why

Keep each archive paired with its own receiver through completion, then test that the read schema survives deployment.

### What worked

Home generation 2 published after 41m40.593s. The verifier confirmed expected counts and a pinned query. After deployment, scan.status, scan.list and q.run confirmed the same generation and totals.

### What didn't work

No deployment failures. Three access errors and exclusions make the inventory partial. This is independent of upload completion.

### What I learned

The verified version 1 elapsed time includes collection. It is not a version 2 performance result.

### What was tricky to build

The old actor remained active until it had committed all 5,431 batches. Updating the published application changed no generation keys.

### What warrants a second pair of eyes

Use a new filename and the matching version 2 scanner for future uploads. The old archive remains private and was not rewritten.

### What should be done in the future

A future full-scale version 2 timing needs an approved new collection.

### Code review instructions

The deployment report follows e4ac7da. Review the vault update a9d1cd4 and compare the ticket body. The default profile runs application snapshot 17 and the home profile runs snapshot 3.

### Technical details

Home generation 2 has 21,830,136 file names, 3,688,435 directories and scanned=2. The report body is identical in both repositories.

## Step 6: Evaluate read plans and publish the directory ID study

The user requested another detailed textbook-style project report. I preserved the earlier write-performance article and investigated the remaining read-performance question in a new vault note. The workload and captured query plans are in 7bc6ed3.

### Prompt Context

**User prompt:** See Step 1.

**Assistant interpretation:** Evaluate read plans and publish the directory ID study.

**Inferred user intent:** Remove repeated interpretation and serialization from bulk imports, measure the result, and share a reproducible account.

### What I did

Reused the layout fixture, compared six operations on three schemas before and after ANALYZE, and recorded results in sources/query-plans.txt. Published the article to go-go-parc main at 632e736.

### Why

A smaller representation can lose the ordered key used to select a subtree. The article needed evidence for the proposed replacement.

### What worked

The ordinary compact subtree query took 124.451 ms before statistics. Two disjoint parent searches with UNION ALL took 0.407 ms with identical aggregates. All six printed SQL examples ran on the illustrative fixture.

### What didn't work

The first file-first join did not consistently produce a size-ordered access path. The analyzed clustered plan used by_ext and took 118.680 ms. I included that negative result and measured a correlated scalar lookup as well.

### What I learned

ANALYZE changed the preferred direction of the join. The ordinary compact scalar top-ten query stayed near 15 microseconds in both runs.

### What was tricky to build

I added full-path tie breaking so that tests compare the same rows, then verified each projection against the original file table. This is stricter than the UI’s default size ordering.

### What warrants a second pair of eyes

Node SQLite 3.53.1 in memory measures a different environment from the deployed actor. The sample is the first 43 file batches. It does not include all directory identities.

### What should be done in the future

Run populated multi-generation disk tests before changing the live schema.

### Code review instructions

Read design-doc/02-what-a-directory-id-costs-in-sqlite.md. Run `node 03-queries.cjs ARCHIVE` from scripts and repeat with `analyze`.

### Technical details

The full note is 31,565 bytes with two Mermaid diagrams. Frontmatter, SQL execution, equality of article bodies and remote push were verified. The live workbench was unchanged.
