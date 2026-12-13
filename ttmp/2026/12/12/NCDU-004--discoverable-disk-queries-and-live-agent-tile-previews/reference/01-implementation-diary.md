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

## Step 3: Read the trial traces and test a shorter path

The first implementation rendered visible tables. In the transcripts I saw three separate reference lookups for a familiar grouping, a repeated run of the same query, and fx.stat calls missing await. I added automatic columns, generation and partial-scan feedback and used the same executable examples in the prompt.

### Prompt Context
**User prompt :** See Step 1.
**Assistant interpretation:** Build the discoverable private query and preview API and test it in fresh conversations.
**Inferred user intent:** Reduce time to a useful UI without granting the agent writes.
**Commit (code):** 5c085af — Render a live preview from a query and share its validated results
### What I did
- Installed snapshots 7 and 8 with `private-app/run.sh deploy`. Used 01-trial.py in tmux, compared timeline receipts and ran 02-check-results.py.

### Why
- A preview already knows its rows and binding totals. Duplicating those queries delays display.

### What worked
- Each of the three matched questions reached a table in one eval on snapshot 8. The baseline had no card. Snapshot 7 passed the independent SQL check.

### What didn't work
- `python3 scripts/02-check-results.py 042cf0e9 d308223d` from the ticket script path at repo root hit `AssertionError` on `second['rows'] == expected[:2]`. Both rows were correct, but the example omitted explicit allocation order and the natural apparent-size order reversed them. The help trial also clipped nested help strings after 160 characters.

### What I learned
- The model followed the literal exact-path example. Specify order in the recipe. Keep the check strict.

### What was tricky to build
- The agent can embed several help strings in a single object. Preserve their content within the existing whole-result cap.

### What warrants a second pair of eyes
- Ensure the user sees one copy of a table and can revisit the visible result from the transcript. Check user-triggered navigation.

### What should be done in the future
- Re-run all three scenarios and inspect the SQLite comparison.

### Code review instructions
- Start with the trial analysis, agent.js preview and tile.js tableRows. Verify the prompt matches the actual output.

### Technical details
- The browser trial driver created separate threads using the normal Auto control. The live app remained at generation 1.

## Step 4: Verify values, replay and the final prompt

I repeated the exact UI questions against the installed model and used the recorded results as input to an independent SQL check. The final build produces a visible preview on the first call for all three paired tasks. The help probes confirmed that an agent can use several topics in one eval.

### Prompt Context
**User prompt :** See Step 1.
**Assistant interpretation:** Build the discoverable private query and preview API and test it in fresh conversations.
**Inferred user intent:** Reduce time to a useful UI without granting the agent writes.
**Commit (code):** 3653260 — Tune preview-first conversations and replay approved tables without live queries
### What I did
- Deployed through snapshot 11. Compared generation 1 using literal substrings and direct aggregates. Added static history tables, untrusted label checks, combined-output coverage and owner documentation.

### Why
- The live first-result time, recorded calls and actual row values address different failure modes.

### What worked
- `python3 scripts/02-check-results.py a687a0c1 717ad597` passed from the ticket script path at the repository root. Reopening Threads 14 and 15 preserved 10, 2 and 5 rows. All 70 Node tests and the staged check-ui script passed. Ruff checked all three scripts.

### What didn't work
- `python3 scripts/02-check-results.py 2b992285 17c765a7` initially hit `AssertionError` on `first["rows"] == expected`. I had required the newest path on the first turn which asked only when. The revised check requires every requested column, verifies every supplied cell and still requires the newest path on turn two. It passed snapshots 9, 10 and 11. Thread 13 also returned `error: v: v: undefined` for a preview paired with status data. Worker proposal state is now local to an eval and that exact form passes the staged harness.

### What I learned
- The first provider request in Thread 10 took 18,339 ms despite the correct single-tool query. Tool count is easier to compare across runs than end-to-end time.

### What was tricky to build
- The live worker should be able to return other data next to its proposed tile. The worker now records a single proposal during this eval. A field named preview on an ordinary object has no authority. The page independently validates it.

### What warrants a second pair of eyes
- The 9,000-character response allowance can omit historical rows for large results. Live previews still show the complete selected page. The daily operating assumption is a private single-owner profile.

### What should be done in the future
- Use the same prompts on future model upgrades. Preserve the partial-scan caveat.

### Code review instructions
- See the session prefixes and timings in the conversation trials. Check queryBudgetMs, preview, recordedTable and scopeApi.

### Technical details
- Ruff 0.15.9 formatted the ticket scripts. Python SQLite URI read-only access exposed the approved preview receipts. Raw paths and conversations stay outside git.
