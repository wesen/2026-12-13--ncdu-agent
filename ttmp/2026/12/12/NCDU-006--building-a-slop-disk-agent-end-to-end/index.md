---
Title: Building a Slop disk agent end to end
Ticket: NCDU-006
Status: complete
Topics:
    - slop
    - disk-usage
DocType: index
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T21:22:20.330900315-05:00
WhatFor: ""
WhenToUse: ""
---

# Building a Slop disk agent end to end

The [project report](design-doc/01-building-a-slop-disk-agent-from-the-first-query-to-transcript-replay.md) follows one query through the private ncdu workbench. It includes a synthetic scanner fixture, a small Slop agent page, application and server contracts, worker isolation and review, batched rendering, ordered streaming, historical replay, closed tabs and generated descriptions.

## Run the examples

From the ncdu repository root use `node ttmp/2026/12/12/NCDU-006--building-a-slop-disk-agent-end-to-end/scripts/01-fixture.cjs` and `node ttmp/2026/12/12/NCDU-006--building-a-slop-disk-agent-end-to-end/scripts/02-page.cjs`. The first uses the actual in-memory SQLite schema. The second uses jsdom from the installed private-app dependencies and a scripted provider. The [source map](sources/primary-sources.md) lists the 37 pinned files. The [diary](reference/01-investigation-diary.md) records deployment and verification boundaries.

## Publication

The full article is in `go-go-parc/Projects/2026/12/12/PROJECT REPORT - NCDU-006 - Building a Slop disk agent from the first query to transcript replay.md`. The remote main branch was verified at [609be23](https://github.com/go-go-golems/go-go-parc/commit/609be23dd7429b7b404a7904115e310c8202e122).
