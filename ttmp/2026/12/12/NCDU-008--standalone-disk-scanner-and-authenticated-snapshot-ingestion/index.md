---
Title: Standalone disk scanner and authenticated snapshot ingestion
Ticket: NCDU-008
Status: complete
Topics:
    - disk-usage
    - slop
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://disk-scan/pkg/inventory/publish.go
      Note: Authenticated replay
    - Path: repo://disk-scan/pkg/inventory/scan.go
      Note: Concurrent traversal and accounting
    - Path: repo://ncdu-app/lib/disk.js
      Note: Completed snapshot selection
    - Path: repo://ncdu-app/lib/ingest.js
      Note: HTTP contract and SQLite turns
    - Path: repo://private-app/run.sh
      Note: Desktop profiles and authenticated mount
    - Path: repo://private-app/smoke.py
      Note: Loopback verification
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-13T00:09:30.118383614-05:00
WhatFor: ""
WhenToUse: ""
---

# Standalone disk scanner and authenticated snapshot ingestion

A Linux program owns the scan root. A Slop actor imports complete, versioned inventories and serves SQLite queries to the existing workbench. Retire host filesystem access in the Slop backend. Preserve prior generations and transcripts.

- [Intern guide and protocol](design-doc/01-publishing-disk-snapshots-to-the-sqlite-workbench.md)
- [Investigation and implementation diary](reference/01-implementation-diary.md)
- [Milestones](tasks.md)
- [Changes](changelog.md)
