---
Title: Browse and reopen agent conversations
Ticket: NCDU-005
Status: complete
Topics:
    - slop
    - disk-usage
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/ui/threads.js
      Note: Tab visibility, indexing, history and generation
    - Path: repo://private-app/app.json
      Note: Owner-only thread and layout preferences
    - Path: repo://private-app/check-ui.cjs
      Note: Staged UI and privacy checks
    - Path: repo://ttmp/2026/12/12/NCDU-005--browse-and-reopen-agent-conversations/scripts/01-history.py
      Note: Chromium reload test and isolated model call
    - Path: repo://ttmp/2026/12/12/NCDU-005--browse-and-reopen-agent-conversations/scripts/permissions_test.go
      Note: Permission matrix against Slop
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T21:02:58.914052858-05:00
WhatFor: ""
WhenToUse: ""
---

# Browse and reopen agent conversations

Closing a tab changes which conversations the current viewer sees in the tab strip. Slop retains each session, turn, tool result and recorded table. Open **History**, optionally choose **Closed only**, and search titles, excerpts or original thread numbers. Selecting an entry reloads its recorded turns. The only action that permanently removes a conversation is **Delete thread**, with explicit confirmation.

## Data and consent

The page reads `agent.list()` and `agent.transcript(id)`. It derives titles and short excerpts locally on each load. **Generate title & summary** asks before sending the selected conversation's opening and two most recent exchanges to `sample`. The prose may contain paths. The request has no tools. Manual titles win. A change in turn count invalidates the displayed AI description.

The per-viewer document `threads/{self}` holds `active`, `closed`, `titles` and `generated`. Both manifests seal the parent collections and explicitly permit the matching viewer on each child. The private app requires owner access. The same correction applies to `layout/{self}`.

## Verification

Private snapshot 13 passed the local Chromium exercise with 14 conversations. Thread 14 stayed closed over a reload and both recorded tables returned on reopen. The original selection was restored. An invented exchange exercised real summary generation without submitting any saved conversation. See the [implementation diary](reference/01-implementation-diary.md), [browser check](scripts/01-history.py) and [Slop rule test](scripts/permissions_test.go).
