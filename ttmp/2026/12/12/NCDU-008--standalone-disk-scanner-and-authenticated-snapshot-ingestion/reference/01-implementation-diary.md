---
Title: Implementation diary
Ticket: NCDU-008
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
LastUpdated: 2026-12-12T23:50:54.767834047-05:00
WhatFor: ""
WhenToUse: ""
---

# Implementation diary

## Step 1: Design the independent scanner and POST protocol

I traced the HTTP door, SQLite query code and existing scanner before writing the guide. The user specifically requested removing hostfs, so this design leaves no active native Slop filesystem capability.

### Prompt Context

**User prompt (verbatim):**

> ok, create a new docmgr ticket and a Create  a detailed analysis / design / implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and technical. Store in the ticket and the nupload to remarkable.
>
> (the doc is detailed, the design is simple, elegant, effectiv, composable, to the point).
>
> THen, implement, commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)

**Additional user direction (verbatim):**

> remove the existing hostfs stuff

**Assistant interpretation:** Design the independent scanner and POST protocol.

**Inferred user intent:** Collect metadata independently while retaining the workbench, query API and owner control.

### What I did

Created NCDU-008 and mapped the Slop mount, delegate, actor and SQL interfaces at Slop 4008adc2 and ncdu 9ebe2a5.

### Why

A stable upload ID and immutable local archive allow replay without another walk. Keeping the existing generation key avoids rewriting the query compiler.

### What worked

Node SQLite returned 3 for a json_each probe on [3]. The guide's JSON examples parsed. `remarquee upload bundle` returned `OK: uploaded NCDU-008 Publishing Disk Snapshots to the SQLite Workbench.pdf -> /ai/2026/12/12/NCDU-008`.

### What didn't work

The first combined CLI status probe exceeded the automatic review deadline. A narrower read of `scan.status` succeeded and showed generation 1 walking, with 7,841,156 entries.

### What I learned

Bearer authentication is opt-in on a live mount. `pkg/doors/pages/apitoken.go` enforces write scope and `pkg/registry/api.go` defines the one MiB default.

### What was tricky to build

Moving the walker must retain confinement, stable hard-link ownership and coverage information. The scan on the running owner profile must not be silently lost.

### What warrants a second pair of eyes

Review the actor trust boundary and tests for changed retries and scope confusion.

### What should be done in the future

Implement and measure the collector, actor and live mount in separate steps.

### Code review instructions

Read the design's two diagrams and the three request examples. Compare the wire model to `ncdu-app/sql/001_index.sql`.

### Technical details

Delivery receipt confirms reMarkable cloud acceptance. The PDF describes the design before implementation. Later changes belong in the diary.

## Step 2: Extract the scanner and implement archive replay

I moved traversal into a separate Linux Go module. The user subsequently authorized stopping the old scan and instances. I sent scan.cancel, revoked both grants and stopped home and default with run.sh. Both stop commands returned successfully.

### Prompt Context

**User prompt:** See Step 1.

**Assistant interpretation:** Extract the scanner and implement archive replay.

**Inferred user intent:** Collect metadata independently while retaining the workbench, query API and owner control.

### What I did

Moved the confined reader and tests into `pkg/walk`. Implemented aggregation, archive creation and HTTP replay in `pkg/inventory` and exposed them with Glazed.

### Why

Avoid running privileged filesystem operations in a Slop server. Preserve a measurement across transport interruptions.

### What worked

Build, vet, tests and race tests passed. CLI exclusion probe produced two directory rows and zero files, with scanned=2 on the root.

### What didn't work

The sandbox denied Go cache writes. Repeating the same build with access to the local Go cache worked.

### What I learned

A hard link may appear on either worker first. Ownership must depend on path order.

### What was tricky to build

Keep only directory state and multiply linked identities for rollup. Batch by encoded size including the envelope.

### What warrants a second pair of eyes

Inspect token file permissions, URL validation and confinement in `pkg/walk`.

### What should be done in the future

Measure actual actor throughput with an uploaded fixture.

### Code review instructions

Run `cd disk-scan && go test -race ./...`. Inspect the interrupted HTTP test, then follow Create and Replay.

### Technical details

Parent f862ae2. Each request receives a global sequence within its upload. Replay sends identical JSON for server-side digest verification.

## Step 3: Publish validated batches into SQLite and query completed snapshots

I removed the host reader from Slop in 078e3468, then replaced the private actor with HTTP routes and a read-only query index. The archive producer is in 3d3b153.

### Prompt Context

**User prompt:** See Step 1.

**Assistant interpretation:** Publish validated batches into SQLite and query completed snapshots.

**Inferred user intent:** Collect metadata independently while retaining the workbench, query API and owner control.

### What I did

Deleted hostfs configuration, wiring and module code. Added migration 005, route handlers, receipts, completion checks, source selectors and the waiting UI.

### Why

Keep the same SQL planner for both the workbench and agent. Retain immutable migration files for installed stores.

### What worked

Slop build and tests with `-tags sqlite_fts5` passed for actor, config, host and doors. All 68 Node tests passed. The live receiver accepted 8 files and 3 directories.

### What didn't work

The first CLI publication returned `POST /scans: HTTP 403`. I had read claims.ncdu.source. Slop already selects the running app in `pkg/actor/actor.go` so the correct field is claims.source.

### What I learned

The actor SQLite binding accepted json_each with one bound JSON array. A 912,001-byte array of 12,000 synthetic rows published in 0.554 s including Go startup, opening, directory batch and completion.

### What was tricky to build

A late completion must preserve the newer default generation. I selected max complete gen and tested completion in reverse order.

### What warrants a second pair of eyes

Review fixed SQL identifiers, path validation, claim checks on every route and root count checks. A publisher is trusted to report truthful amounts.

### What should be done in the future

Measure sustained performance separately. This synthetic sample uses short unique paths on a small database.

### Code review instructions

Run `cd ncdu-app && pnpm test`. Read `lib/ingest.js` beside `test/disk.test.js` and follow the snapshot from components.js into disk.js.

### Technical details

Each batch writes normalized rows and a SHA-256 receipt in a single actor turn. Exact retries after completion return the same generation. GET progress is scoped by ID and source.
