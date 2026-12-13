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
