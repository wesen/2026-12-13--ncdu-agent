---
Title: Bulk SQLite ingestion for disk snapshots
Ticket: NCDU-009
Status: active
Topics:
    - disk-usage
    - slop
DocType: index
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-13T00:34:27.326765358-05:00
WhatFor: ""
WhenToUse: ""
---

# Bulk SQLite ingestion for disk snapshots

Move disk snapshot row preparation into the scanner, send raw batches to SQLite, verify publication safety and compare index strategies. The earlier protocol and first measurements are in NCDU-008.

- [Project report](design-doc/01-profiling-and-redesigning-a-sqlite-snapshot-importer.md)
- [Implementation diary](reference/01-implementation-diary.md)
- [Milestones](tasks.md)
- [History](changelog.md)
