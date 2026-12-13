---
Title: Implementation diary
Ticket: NCDU-004
Status: active
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T20:14:22.995267309-05:00
WhatFor: ""
WhenToUse: ""
---

# Implementation diary

## Step 1: Establish the baseline

I compared the saved cleanup run with the query planner and created a browser driver for real Desktop trials. The question is whether a model can produce a visible, correct table before the final answer.

### Prompt Context
**User prompt (verbatim):** "ok, can you create a new ticket and a design doc and then build it. and  would like you to conduct sessions where you pretend to be a user talking to the slop ncdu agent, and then we can use the resulting transcripts to optimize and improve the prompt and the API. Remember that no backwards compatibility is needed."
**Assistant interpretation:** Build the discoverable private query and preview API and test it in fresh conversations.
**Inferred user intent:** Reduce time to a useful UI without granting the agent writes.

### What I did
- Used docmgr for NCDU-004, tested SQL intervals in sqlite3 -readonly and located worker formatting and card rendering.

### Why
- The recorded 24 calls provide a failure case. A new thread also tests the normal user path.

### What worked
- Python 3.11.4 imports Playwright and the installed Chromium shell reached the workbench. The 16-directory SQL probe took 478 ms.

### What didn't work
- `curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:18320/` returned “Failed to connect to 127.0.0.1 port 18320” in the sandbox. Host access reached Slop. `playwright --version` reported “pyenv: playwright: command not found”. Selected the installed interpreter explicitly.

### What I learned
- The private worker also cuts all strings at 160 characters. A long help page needs to survive serialization.

### What was tricky to build
- The agent tool and the manual worker use different permissions. A preview must remain entirely read-only until a human clicks.

### What warrants a second pair of eyes
- Check membership before limit and that untrusted results never choose an action.

### What should be done in the future
- Run baseline and candidate sessions.

### Code review instructions
- Read the design and scripts/01-trial.py. Run each conversation in a fresh tmux session after using the launcher login command.

### Technical details
- The trial script uses the provided Desktop handoff and a fresh browser. No credential capture or exported row data.

## Step 2: Measure a fresh failure and expose existing SQL

The baseline user asked for a five-row extension tile. The fresh thread finished in 7.2 seconds with one successful query and no visible tile. Its JSON also used ext instead of key and incorrectly nested ordering. I added the private reference and activity projection.

### Prompt Context
**User prompt :** See Step 1.
**Assistant interpretation:** Build the discoverable private query and preview API and test it in fresh conversations.
**Inferred user intent:** Reduce time to a useful UI without granting the agent writes.
**Commit (code):** f3ea5f4 — Expose SQL filters and directory activity with private runtime help
### What I did
- Removed .at(), implemented membership and enriched bounded pages in disk.run. Shared the IR field list with the component docs. Exposed topics in the Docs pane and retained long top-level strings.

### Why
- The SQL engine already handles membership. A query tree is less error-prone than reconstructing it in a reply.

### What worked
- `cd ncdu-app && pnpm test` passed 70 tests. Node's help probe produced the actual directory columns and contextual examples.

### What didn't work
- `git add -- ttmp/2026/12/12/NCDU-004--discoverable-disk-queries-and-live-agent-tile-previews` failed with “Unable to create .../.git/index.lock: Read-only file system”. Retried with repository write approval for 7ea5a0d.

### What I learned
- The one-call baseline proves that the presentation failure is independent of the tool-round limit.

### What was tricky to build
- Ordering by mtime alone produces arbitrary results on equal build timestamps. Added path as a secondary ordering key.

### What warrants a second pair of eyes
- Check the projection cost on highly overlapping trees. Confirm only SQL runs inside the private actor.

### What should be done in the future
- Validate previews and repeat the same prompt.

### Code review instructions
- See disk.test.js, docs.js, components.js and disk.js. Inspect the private DocNode under both grouping and limit.

### Technical details
- Projection adds metadata to the final bounded page, preserves exact pre-limit counts and reads the same generation.
