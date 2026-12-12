---
Title: Private local ncdu on Slop Desktop
Ticket: NCDU-003
Status: complete
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/app.json
      Note: Capabilities
    - Path: repo://ncdu-app/scripts/local-up.sh
      Note: Fixture-only setup
    - Path: repo://ncdu-app/ui/main.js
      Note: Workbench entry
    - Path: repo://ttmp/2026/12/12/NCDU-003--private-local-ncdu-on-slop-desktop/scripts/01-index-proof.cjs
      Note: Reproduce accounting evidence
ExternalSources: []
Summary: Run a private ncdu instance against a disposable real Linux directory using Slop Desktop authentication.
LastUpdated: 2026-12-12T18:41:56.862694744-05:00
WhatFor: ""
WhenToUse: ""
---

# Private local ncdu on Slop Desktop

## Goal

Run a private ncdu instance against a disposable real Linux directory using Slop Desktop authentication.

This is the integration ticket and home of the shared design. It depends on SLOP3-044 for filesystem access and NCDU-002 for incremental accounting. Start the authentication and isolation tests while those are in progress.

Done when a fresh profile passes the walkthrough, denial tests, restart, revocation and purge without a guest grant or external model.

## Start here

- [Intern guide and shared API contract](../NCDU-003--private-local-ncdu-on-slop-desktop/design-doc/01-from-a-linux-directory-to-a-private-ncdu-workbench.md)
- [Implementation tasks](tasks.md)
- [Implementation diary](diary/01-implementation-diary.md)
- [Changelog](changelog.md)

## Related tickets

- [SLOP3-044](/home/manuel/code/wesen/slop-worktrees/ncdu-hostfs/ttmp/2026/12/12/SLOP3-044--scoped-read-only-host-filesystem-for-slop-actors/index.md)
- [NCDU-002](../NCDU-002--incremental-disk-indexing-and-safe-queries-for-ncdu/index.md)
