---
Title: Implementation diary
Ticket: NCDU-002
Status: active
Topics:
    - disk-usage
    - filesystem
    - js-api
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Design checkpoint and next experiment"
LastUpdated: 2026-12-12T18:15:00.242403748-05:00
WhatFor: ""
WhenToUse: ""
---
# Implementation diary

## 2026-12-12 · Design checkpoint

At d9cdf15 the loop in writeIndex slices arrays without ending the actor turn. The NCDU-003 probe also reproduces an incomplete propagation of directory errors. Start with these as regression tests.

Implementation is pending. Record the first test result here, including the exact failure if it disagrees with this design.

## Step 1: Separate scan attempts from readable results

I implemented the persistent directory queue, the two accounting passes and the private store entry point. The workbench only imports the shared formatting and treemap helpers. The actor accepts a declarative subset of the existing expression language.

### Prompt Context

**User prompt (verbatim):**

Then, implement them step by step, commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)

After each ticket,  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill).
 Commit and push the bsidian vault when done (go-go-parc vault).

**Assistant interpretation:** Deliver incremental private indexing with tests and a technical report.

**Inferred user intent:** Make real disk assessment usable while preserving the owner’s control over local data.

### What I did

Added sql/004_walk.sql, lib/disk.js, test/disk.test.js and private-app. Corrected the shared prefix predicate and propagation order.

### Why

A separate entry point omits agent RPC, file bytes and destructive actions. A separate work table lets a new migration avoid rewriting old schemas.

### What worked

node ncdu-app/test/disk.test.js passed all three cases. cd private-app && pnpm build passed TypeScript checks and produced a 310.0 kB minified script. The full node --test test/*.test.js command passed all seven files.

### What didn't work

pnpm exec prettier --version reported ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL Command "prettier" not found. Added a local dev dependency offline. The renderer compiled despite pnpm skipping the esbuild install script.

### What I learned

A child may precede its parent in a page of rollups. Fetch each total after applying earlier rows.

### What was tricky to build

A continuation can arrive after another scan has started. Compare the generation, running state, pending directory and cursor before rearming the named alarm.

### What warrants a second pair of eyes

Verify Slop alarm continuations against a real server in NCDU-003. The 200-row accounting batch matches the original insert slice and the tests force multiple crossings.

### What should be done in the future

Measure real wake-up overhead and linked file totals in the integrated profile.

### Code review instructions

Run node ncdu-app/test/disk.test.js and pnpm --dir private-app build. Review scanner.walk, account, rollup and run.

### Technical details

The UI tracks generation in the RTK Query key. Queries bypass q_results, validate the full chain and reject any remaining JS operation. The actor uses the existing 5000-row and 16-bind limits.

## Validation and publication checkpoint

448ddca · All seven Node test files and pnpm --dir private-app build passed. The 401-directory fixture exceeds two accounting batches. The authority and live alarm tests belong to NCDU-003.

Vault report prepared in Projects/2026/12/12/PROJECT REPORT - NCDU-002 - Publishing a disk index one actor turn at a time.md.
