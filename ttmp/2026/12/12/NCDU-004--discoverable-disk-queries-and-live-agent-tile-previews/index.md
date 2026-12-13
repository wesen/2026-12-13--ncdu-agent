---
Title: Discoverable disk queries and live agent tile previews
Ticket: NCDU-004
Status: complete
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/test/disk.test.js
      Note: Indexed query tests
    - Path: repo://private-app/check-ui.cjs
      Note: Staged browser behavior
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T20:34:17.902056158-05:00
WhatFor: ""
WhenToUse: ""
---

# Discoverable disk queries and live agent tile previews

A user asking for a cleanup browser should see a working table during the conversation. The owner decides whether to keep it. The work covers the private /demo index, the shared JavaScript query builder, runtime help, the page and real conversation trials.

- [Design](./design-doc/01-from-a-cleanup-question-to-a-validated-tile.md)
- [Trials](./analysis/01-conversation-trials.md)
- [Diary](./reference/01-implementation-diary.md)
- [Tasks](tasks.md) and [changelog](changelog.md)
