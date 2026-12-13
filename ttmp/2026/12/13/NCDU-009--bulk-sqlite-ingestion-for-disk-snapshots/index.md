---
Title: Bulk SQLite ingestion for disk snapshots
Ticket: NCDU-009
Status: complete
Topics:
    - disk-usage
    - slop
DocType: index
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-13T01:02:48.356340052-05:00
WhatFor: ""
WhenToUse: ""
---

# Bulk SQLite ingestion for disk snapshots

Move disk snapshot row preparation into the scanner, send raw batches to SQLite, verify publication safety and compare index strategies. The earlier protocol and first measurements are in NCDU-008.

- [Project report](design-doc/01-profiling-and-redesigning-a-sqlite-snapshot-importer.md)
- [Read performance and directory IDs](design-doc/02-what-a-directory-id-costs-in-sqlite.md)
- [Implementation diary](reference/01-implementation-diary.md)
- [Milestones](tasks.md)
- [History](changelog.md)
