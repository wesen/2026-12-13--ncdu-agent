---
Title: Implementation diary
Ticket: NCDU-003
Status: active
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Design checkpoint and next experiment"
LastUpdated: 2026-12-12T18:15:00.615253548-05:00
WhatFor: ""
WhenToUse: ""
---
# Implementation diary

## 2026-12-12 · Design checkpoint

Inspected the merged desktop mode and the fixture launcher. Local email login and automatic guest grants rule out sharing the fixture server. The next experiment should bring up an isolated desktop profile with hostfs still disabled.

Implementation is pending. Record the first test result here, including the exact failure if it disagrees with this design.

## Step 1: Check the baseline and publish the design

I traced the existing actor, catalog and desktop login. The new guide follows a concrete directory through all three tickets. The design review exposed an ambiguity about directory position, so I added a child-directory call and paired YAML and grant examples.

### Prompt Context

**User prompt (verbatim):**

Ok, create the 3 tickets in the appropriate repositories, and Create  a detailed analysis / design / implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and technical. Store in the ticket and the nupload to remarkable.


The document is detailed, the design is clear, effective, simple, elegant. No backwards compatibility needed, you can refactor as much as needed to make this solid.

Then, implement them step by step, commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)

After each ticket,  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill).
 Commit and push the bsidian vault when done (go-go-parc vault).

**Assistant interpretation:** Deliver a private Desktop profile and the shared guide with tests and a technical report.

**Inferred user intent:** Make real disk assessment usable while preserving the owner’s control over local data.

### What I did

Created three workspaces with docmgr and added scripts/01-index-proof.cjs.

### Why

Preserve a small reproducible baseline before changing the program.

### What worked

All ticket doctor checks passed. remarquee upload bundle returned OK: uploaded NCDU-003 Private Linux Disk Workbench.pdf -> /ai/2026/12/12/NCDU-003.

### What didn't work

node scripts/01-index-proof.cjs (using the ticket path from repository root) recorded [ [ '/demo', 1 ], [ '/demo/x', 2 ], [ '/demo/x/y', 2 ] ]. Root coverage was incorrect.

### What I learned

Batching array slices does not yield the actor transaction.

### What was tricky to build

The server grants by app while a scanner should run for only one instance.

### What warrants a second pair of eyes

Check that the private app never exposes fixture execution paths.

### What should be done in the future

Implement the platform module before wiring the real store.

### Code review instructions

Read design-doc/01 and run the script from section 1.

### Technical details

SQLite 3.53.1 returned 81920 raw, 73728 unique and 12288 allocated bytes.

## Step 2: Exercise Desktop authentication and a real scan

I launched the worktree through tmux and indexed a disposable tree on Linux. An independently computed set of device and inode pairs matched the published totals. No personal directories were scanned.

### Prompt Context

**User prompt ** See Step 1.

**Assistant interpretation:** Deliver a private Desktop profile and the shared guide with tests and a technical report.

**Inferred user intent:** Make real disk assessment usable while preserving the owner’s control over local data.

### What I did

Added private-app/run.sh, smoke.py, check-login.py and check-ui.cjs. Ran the start, stop, restart, untrust and purge operations.

### Why

The original local-up grants guests and enables a passwordless login. The new profile binds loopback, stages named files and passes a freshly generated launch secret to Desktop mode.

### What worked

The first manual scan returned 65542 apparent bytes, 4096 allocated, 4096 duplicate allocation, eight observations and partial coverage. The HTTP test observed 401 before login, 303 on first use, 400 on replay and 200 for the owner view.

### What didn't work

Browser discovery returned “No browser is available” and a subsequent list returned []. Used an HTTP integration test and a separate DOM test. During script generation zsh reported “parse error near `;;'” because two heredocs used the same delimiter. Regenerated with distinct delimiters. git add for the design initially reported “fatal: Unable to create '/home/manuel/code/wesen/2026-12-13--ncdu-agent/.git/index.lock': Read-only file system”. The approved Git invocation succeeded after removing a trailing blank line flagged by git diff --cached --check.

### What I learned

Desktop owner login and a live site use separate HTTP exchanges. A callback replay must not create a second session.

### What was tricky to build

The private login link lives in an owner-only file. The launcher redirects secret input through a file descriptor and waits for the new server’s pidfile. No existing listener is trusted.

### What warrants a second pair of eyes

The DOM test uses a controlled bridge and the HTTP test opens a real live view. No full browser interaction was available.

### What should be done in the future

Recheck the sign-in links in a graphical session. Keep the real-data workflow separate from the fixture.

### Code review instructions

Run python3 private-app/smoke.py as an ordinary user without an installed state directory. Check the exact staging list and the trust config.

### Technical details

Snapshot 1, store ncdu1, root label derived from device and inode. After withdrawal scan.start returned “error: actor_error: Error: hostfs grant unavailable at start (lib/disk.js:60:22(10))” while generation 1 remained readable.

## Step 3: Measure the cost of the alarm schedule

The automated fixture was small enough that polling dominated the latency. I kept the durable start alarm and reused Slop’s existing real I/O continuation mechanism to avoid a one-second wait at every directory page.

### Prompt Context

**User prompt ** See Step 1.

**Assistant interpretation:** Deliver a private Desktop profile and the shared guide with tests and a technical report.

**Inferred user intent:** Make real disk assessment usable while preserving the owner’s control over local data.

**Commit (code):** 9b426a8 — private launcher and integration fixture

### What I did

Compared python3 -u smoke.py before and after changing scanner.step. Passed use("time") from the private entry point and updated the Node test harness.

### Why

Manager.Start uses a one-second ticker. Actor.io already settles a walk in a new transaction. SQL-only steps can use time.sleep(0) to yield.

### What worked

The same 209 observations, including 201 additional empty files, produced 206 non-directory names, 65542 apparent and 4096 allocated bytes. The polling interval from the start reply to first observed completion fell from 8.39 s to 0.47 s. All 68 Node cases passed.

### What didn't work

The initial design scheduled an alarm even after a real I/O yield. It passed correctness checks but the polling delay accumulated. No assertion failed.

### What I learned

The unit of scheduling does not need to be the unit of SQL commit.

### What was tricky to build

Every continuation checks the running generation again. A cancel during I/O must precede any new SQL writes from that page.

### What warrants a second pair of eyes

These are two end-to-end observations including CLI overhead. They do not establish a throughput guarantee for home directories.

### What should be done in the future

Profile a wide tree before tuning account batch size. A server stop during a scan requires cancellation and rescan if work stalls.

### Code review instructions

Review scanner.step against pkg/actor/modules.go timeModule and pkg/actor/manager.go Start. Use the same smoke fixture.

### Technical details

Both runs rejected anonymous callers and executable query IR, restored the result after restart, then refused a scan after withdrawal.

## Final integration checkpoint

At e8a9eed, the scanner uses one durable start alarm and real I/O continuations. I tightened the DOM check by replacing synthetic rows with a replay of the actual actor response and by staging a real filename containing markup. The third run of python3 -u private-app/smoke.py completed successfully. It observed the complete result after 0.82 seconds, including CLI polling. The DOM showed both independently calculated totals, literal text and partial coverage. The HTTP checks repeated successfully and cleanup retired the test profile. The earlier manual temporary tree was removed separately.

The guide now includes deployment, the scheduling change and owner instructions. The original upload is preserved. The implementation edition returned OK: uploaded NCDU-003 Private Linux Disk Workbench Implementation Edition.pdf -> /ai/2026/12/12/NCDU-003.

## Validation and publication checkpoint

84b4162 · All integration assertions passed on the disposable Linux tree. The controlled DOM run rejected unexpected fetches and replayed the actual actor results. A connected graphical browser remained unavailable. Verified the go-go-parc push by comparing git ls-remote origin refs/heads/main with git rev-parse HEAD. Both returned c221e7fcacda39feaa3e700613609c70fdd518be, containing only the three project reports.

Vault report prepared in Projects/2026/12/12/PROJECT REPORT - NCDU-003 - Running a private disk workbench under Slop Desktop authentication.md.

## Step 4: Renew the owner sign-in without interrupting a scan

The owner reached Slop's generic Desktop sign-in page after the launcher link expired. The server uses Desktop authentication without an Electron parent. I added an on-demand renewal command to the existing tmux supervisor so the owner can open a new link without restarting the server.

### Prompt Context

**User prompt (verbatim):** "how do I open slop desktop?"

**User follow-up (verbatim):**

> I get : Sign in to slop
>
> This is the server of Slop Desktop. Open Slop Desktop to sign in.

**Assistant interpretation:** Restore the private workbench sign-in route.

**Inferred user intent:** Use the already running instance, preserving its index.

### What I did

Added run.sh login and extended smoke.py to redeem the initial and renewed owner links independently.

### Why

The first script discarded its launch secret as soon as it created a link. An unrelated Electron process cannot obtain a handoff for this server. Retaining the per-launch value in the supervisor lets the original launcher perform the authorized Desktop exchange again.

### What worked

An isolated copy on port 18321 passed python3 -u smoke.py. Both sign-in sequences produced a 303 callback, a 400 on replay, and a 200 owner view. Guest denial, DOM rendering, restart, untrust and cleanup also passed.

### What didn't work

The original link expired after two minutes. The generic login form displayed “Open Slop Desktop to sign in.” A tmux display-message probe using an exact session target returned a blank pane PID. The list-panes equivalent returned the supervisor's PID.

### What I learned

An owner workflow must support renewing a one-time code for the lifetime of the server.

### What was tricky to build

USR1 interrupts Bash wait. A small signal experiment confirmed that the supervisor can wait again. The handler publishes login.html by rename so the browser cannot see a half-written file.

### What warrants a second pair of eyes

The tmux pane PID must match the current supervisor's ready marker before signaling. Only the owner's account should be able to read the profile. Do not log one-time links.

### What should be done in the future

Check the two-link experience in an interactive browser.

### Code review instructions

Read the login and _serve cases in private-app/run.sh. Run private-app/smoke.py with no existing profile.

### Technical details

The supervisor keeps the secret in a shell variable. The exchange uses standard input, a loopback connection and the existing Desktop endpoint. The login command returns only the local file path.
