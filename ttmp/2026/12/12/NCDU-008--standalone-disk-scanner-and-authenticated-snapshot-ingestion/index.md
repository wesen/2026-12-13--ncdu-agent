---
Title: Standalone disk scanner and authenticated snapshot ingestion
Ticket: NCDU-008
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
LastUpdated: 2026-12-12T23:50:54.452165386-05:00
WhatFor: ""
WhenToUse: ""
---

# Standalone disk scanner and authenticated snapshot ingestion

A Linux program owns the scan root. A Slop actor imports complete, versioned inventories and serves SQLite queries to the existing workbench. Retire host filesystem access in the Slop backend. Preserve prior generations and transcripts.

- [Intern guide and protocol](design-doc/01-publishing-disk-snapshots-to-the-sqlite-workbench.md)
- [Investigation and implementation diary](reference/01-implementation-diary.md)
- [Milestones](tasks.md)
- [Changes](changelog.md)
