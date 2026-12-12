---
Title: Incremental disk indexing and safe queries for ncdu
Ticket: NCDU-002
Status: complete
Topics:
    - disk-usage
    - filesystem
    - js-api
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/actor.js
      Note: Generation lifecycle
    - Path: repo://ncdu-app/lib/index.js
      Note: Accounting
    - Path: repo://ncdu-app/lib/query.js
      Note: Query operations
    - Path: repo://ncdu-app/ui/bridge.js
      Note: Provider selection
ExternalSources: []
Summary: Build a resumable, private metadata index and expose it through the existing workbench.
LastUpdated: 2026-12-12T18:30:38.361704937-05:00
WhatFor: ""
WhenToUse: ""
---

# Incremental disk indexing and safe queries for ncdu

## Goal

Build a resumable, private metadata index and expose it through the existing workbench.

Start with synthetic pages using the SLOP3-044 contract. Test with the live module under NCDU-003. Keep the fixture demo available as a separate store. A real scan must never produce simulated findings or freed-byte claims.

Done when the owner can scan, cancel, rescan and query a directory while seeing correct allocation, partial coverage and generation identity.

## Start here

- [Intern guide and shared API contract](../NCDU-003--private-local-ncdu-on-slop-desktop/design-doc/01-from-a-linux-directory-to-a-private-ncdu-workbench.md)
- [Implementation tasks](tasks.md)
- [Implementation diary](diary/01-implementation-diary.md)
- [Changelog](changelog.md)

## Related tickets

- [SLOP3-044](/home/manuel/code/wesen/slop-worktrees/ncdu-hostfs/ttmp/2026/12/12/SLOP3-044--scoped-read-only-host-filesystem-for-slop-actors/index.md)
- [NCDU-003](../NCDU-003--private-local-ncdu-on-slop-desktop/index.md)
