---
Title: Conversation trials
Ticket: NCDU-004
Status: active
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: analysis
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ttmp/2026/12/12/NCDU-004--discoverable-disk-queries-and-live-agent-tile-previews/scripts/01-trial.py
      Note: Real conversations and measured browser timings
    - Path: repo://ttmp/2026/12/12/NCDU-004--discoverable-disk-queries-and-live-agent-tile-previews/scripts/02-check-results.py
      Note: Independent SQLite verification
    - Path: repo://ttmp/2026/12/12/NCDU-004--discoverable-disk-queries-and-live-agent-tile-previews/scripts/03-test-page.py
      Note: Synthetic UI harness
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T20:14:23.071471172-05:00
WhatFor: ""
WhenToUse: ""
---

# Conversation trials

## How to read the evidence

I entered ordinary questions through the Slop UI, using a new thread per scenario and keeping the exact-path follow-up in the same conversation. The trial driver used Chromium, Desktop authentication, the real /demo index at generation 1, the existing Pi and Lunaroute DeepSeek 4.1 Flash configuration, and Auto for approved read-only metadata. Auto makes these times unsuitable for estimating a manual review workflow. The driver requested no saves. The Slop model and 24-round budget stayed in place.

Thirteen threads produced 18 turns and 36 frontend tool calls. Two calls returned explicit errors, both recovered within their turns. This count excludes a missed await that yielded a placeholder. All raw sessions remain in the owner's local Slop storage. The identifiers below are session prefixes. The table uses the first observed inline tile in Chromium and wall time until Send re-enabled. The driver polls at 200 ms intervals, so hundredths are observed timings and include scheduling overhead. Tokens are provider-reported input including cached context and output, summed within a turn.

The older historical cleanup session (prefix `da4452db`) used 24 eval calls in about 208 seconds and ended with `max_rounds`. It supplied an investigation case, not a paired control. Its user text, conversation history and data exploration differ from these questions.

## Results

| Desktop snapshot | Thread and session | Task | Eval calls | First tile (s) | End (s) | Input / output tokens | Rows |
|---|---|---|---:|---:|---:|---:|---:|
| Before | 3 · 404fe00b | Extensions | 1 | none | 7.20 | 1794 / 458 | none |
| 7 | 4 · b8cdfe7f | Cleanup | 4 | 11.88 | 14.56 | 7253 / 1129 | 10 |
| 7 | 4 · b8cdfe7f | Two paths | 4 | 5.48 | 6.92 | 19250 / 1235 | 2 |
| 7 | 5 · 981ecef4 | Extensions | 6 | 7.52 | 12.47 | 10362 / 1090 | 5 |
| 8 | 6 · d308223d | Extensions | 1 | 2.94 | 4.81 | 2050 / 330 | 5 |
| 8 | 7 · 042cf0e9 | Cleanup | 1 | 3.55 | 6.01 | 2793 / 878 | 10 |
| 8 | 7 · 042cf0e9 | Two paths | 1 | 2.74 | 3.77 | 5453 / 387 | 2, reversed |
| 8 | 8 · 117dfede | Help | 4 | 15.91 | 24.98 | 7518 / 2847 | 2 and 1 |
| 9 | 9 · 2b992285 | Cleanup | 2 | 9.16 | 10.40 | 3836 / 833 | 10 |
| 9 | 9 · 2b992285 | Two paths | 1 | 2.73 | 4.78 | 4804 / 321 | 2 |
| 9 | 10 · 17c765a7 | Extensions | 1 | 19.57 | 23.06 | 2121 / 315 | 5 |
| 10 | 11 · 79b169c8 | Cleanup | 1 | 3.35 | 6.84 | 2912 / 555 | 10 |
| 10 | 11 · 79b169c8 | Two paths | 1 | 4.36 | 7.44 | 5207 / 395 | 2 |
| 10 | 12 · 85697aa2 | Extensions | 1 | 9.00 | 9.83 | 2176 / 350 | 5 |
| 10 | 13 · f957c236 | Help | 4 | 9.13 | 22.32 | 11748 / 1862 | 2 |
| 11 | 14 · a687a0c1 | Cleanup | 1 | 3.14 | 5.19 | 2938 / 387 | 10 |
| 11 | 14 · a687a0c1 | Two paths | 1 | 3.36 | 5.82 | 5059 / 343 | 2 |
| 11 | 15 · 717ad597 | Extensions | 1 | 5.25 | 7.71 | 2167 / 159 | 5 |

## What the conversations changed

**The model could already compute the answer.** The extension baseline ran the right aggregation, then reconstructed the query incorrectly in a JSON fence. It used ext for the group key and a property for ordering. Neither the UI nor the model checked that reconstruction. Snapshot 7 made the actual query the input to the renderer. A tool now receives a response after the page has checked and rendered its bindings.

**Documentation has an inference cost.** Thread 5 opened the help index, groups and tiles in three calls, ran a query, previewed the same query and fetched scan status. Thread 4 queried the same directories repeatedly. One follow-up returned two Promise placeholders, then retried with await. Snapshot 8 placed the two working examples in the prompt and gave tables sensible default columns. Feedback includes totals, generation and partial status. The normal path can skip preliminary queries. Help is reserved for questions outside the examples.

**Render success does not imply correct analysis.** The second turn in Thread 7 selected the right directories in the wrong order. SQL membership does not maintain array order and the source sorts by apparent bytes. Snapshot 9 specified allocation order. The help trial showed nested strings cut mid-sentence. The worker now applies the overall output allowance. Recorded previews use approved cells without invoking worker code or refreshing bindings.

**A useful validation error prevented a silent display defect.** Thread 9 asked for files in a directory table. The validator named the available fields. On its next attempt the model used nfiles. Snapshot 10 explicitly distinguished grouped and directory columns. The help session combined a preview and a status result in one return object. The worker mistook the entire object for the tile. Treating ui.preview as an invocation-scoped proposal fixed that ambiguity in snapshot 11. The exact combined form is also a regression test in check-ui.cjs.

**Latency varies even with one call.** In Thread 10 the first provider request alone took 18,339 ms. The paired measure with the clearest result is tool count. Across cleanup, refinement and extensions, snapshot 7 used 14 calls and snapshot 11 used three. This is a small sample using particular prompts and cached contexts. The help scenario was intentionally exploratory and remains a separate measurement.

## Reproduction

Use the ticket's scripts directory as `T` below, from the repository root. The live script needs Python Playwright, a matching Chromium executable, the running authorized Desktop profile, and an enabled provider. It sends private query results to Lunaroute. Use a fresh Desktop login per scenario. The scripts preserve the existing scan. Trial threads are deliberately kept for review.

```sh
private-app/run.sh login
tmux new-session -s ncdu-trial "python3 $T/01-trial.py cleanup"
# Other scenario keys are types and help. An optional second argument selects Chromium.
python3 "$T/02-check-results.py" a687a0c1 717ad597
python3 "$T/03-test-page.py"
(cd ncdu-app && pnpm test)
```

The SQLite checker reads the recorded preview result from `private-app/state/data/agent/timeline.db` and independently queries `stores/ncdu1/store.db` under the same data directory. It compares all ten paths and their requested values, confirms the top two paths in allocation order with the exact newest filenames, and verifies the five extension groups. It uses literal substring comparison for the newest file lookup so it can detect a broken prefix range. The unfiltered totals were 1,031 candidate directories and 3,040 extension groups on this partial generation. Later scans may retire it.

The final two Chrome sessions also switched away and back. The visible row counts survived as 10 and 2 in Thread 14 and 5 in Thread 15. The synthetic harness checks that replay issues no batch query, renders literal text, rejects a bad column, handles a rejected backend binding, limits preview to one batch and never triggers persistence. The trials did not click Save or mutate any indexed files.
