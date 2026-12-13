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
