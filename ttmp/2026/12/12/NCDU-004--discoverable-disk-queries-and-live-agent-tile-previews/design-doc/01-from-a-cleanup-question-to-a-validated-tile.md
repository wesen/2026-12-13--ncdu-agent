---
Title: From a cleanup question to a validated tile
Ticket: NCDU-004
Status: active
Topics:
    - slop
    - filesystem
    - disk-usage
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/lib/components.js
      Note: Fluent declarative operations
    - Path: repo://ncdu-app/lib/disk.js
      Note: Directory activity and scan completeness
    - Path: repo://ncdu-app/lib/docs.js
      Note: Contextual help
    - Path: repo://ncdu-app/ui/agent.js
      Note: Preview feedback and system prompt
    - Path: repo://ncdu-app/ui/eval-worker.js
      Note: Runtime UI helpers
    - Path: repo://ncdu-app/ui/tile.js
      Note: Recorded rows and live navigation
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T20:14:22.918184956-05:00
WhatFor: ""
WhenToUse: ""
---

# From a cleanup question to a validated tile

## The failure we can reproduce

The December 12 conversation about cleanup exhausted the 24 tool rounds. The previous request had failed quota validation, so Slop actually recorded the follow-up “test” as the user text. The fallback model call emitted a JSON code block. Replaying this text through `lib/md.js` yields zero cards. Replacing the fence label with `tile` yields one, but the query lists the largest directories regardless of category. A prompt correction alone fixes the presentation syntax and leaves the selection wrong.

The original second call tried `where("name","in",...)`. The builder demanded a JavaScript predicate, which the private actor rejects. Both name membership and exact path membership already passed the SQL planner and spec validator on an in-memory index. The final call used `files().at(path)` and received all 1,149,092 file names as its total. It silently changed no source. We will remove this ambiguous method.

## Domain and contract

The private workbench operates on a published generation of indexed metadata under `/demo`. Paths are absolute virtual paths, times are Unix seconds, and sizes are bytes. A directory includes its descendants. Overlapping trees must not be added together. Modification times describe recorded entries. They cannot prove when a project was created or used. A partial scan can omit entries.

A component is an immutable builder. `toIR()` returns its serializable query tree. `run()` submits that tree to the actor. SQL fields and operators come from `lib/ir.js` and values are bound parameters in `lib/query.js`. A tile stores the same tree and can run it on a later generation. Rendering a historical chat must never execute a query.

```js
const q = dirs("/demo")
  .where("name", "in", ["node_modules", ".venv"])
  .orderBy("alloc", "desc").limit(16).withActivity()
return ui.preview({
  title: "Dependencies",
  blocks: [ui.table(q, {columns: [
    "path", "alloc", "nfiles", "oldestFileMtime", "newestFileMtime", "newestFilePath"
  ]})]
})
```

- `files()` selects entries and `tree(path)` restricts them to a subtree. `dirs(path)` selects directory summaries. `under(path)` narrows a query. `where("path","in",paths)` selects exact rows. No string parsing or raw SQL is exposed.
- `where(field, cmp, value)` uses the existing operators. Membership takes an array. The fixture's JS predicate engine remains a distinct capability. Private help and errors must lead to SQL.
- Directory activity enriches the returned page only. Use an explicit limit. The same generation and binary path interval used by tree queries determine the minimum file mtime and the newest file ordered by descending mtime and ascending path. Empty trees have nulls. Sorting by computed activity across the index would require a different plan.
- `help()`, `help(topic)`, `help.search(words)` and `help.examples(topic)` expose small, executable recipes. `q.doc()` produces the existing DocNode with the current fields and examples. `q.help()` renders it as Markdown. The worker must preserve long help strings through its result formatter.
- `ui.table(q, options)` builds a table block. `ui.validate(spec)` checks local shape. `return ui.preview(spec)` asks the page to verify actual bindings, show the result and return feedback. A preview carries a v1 tile spec. The owner can save it using the existing button. A failed binding should tell the agent what to correct.

## Execution path

```mermaid
sequenceDiagram
    participant M as Slop agent
    participant W as Isolated worker
    participant P as Workbench page
    participant A as Private actor
    M->>W: eval with explicit return
    W->>P: Proposed preview value
    P->>P: Validate shape and bounds
    P->>A: q.runMany
    A->>A: Validate IR and bind SQL for current generation
    A-->>P: Rows or per-binding errors
    P->>P: Render with those rows
    P-->>M: Approved result summary or error
    opt Owner clicks Open as tile
        P->>A: tile.create with spec
    end
```

The worker is untrusted. The page owns validation and the read-only action list. A preview cannot choose an RPC name. Preserve the code and result approvals, Auto scope, timeout, actor authorization and spec limits. The existing Slop transcript stores the eval and approved result. Keep replay inert. Never send raw login links, database dumps or private row inventories to the ticket.

## Why this design

1. **Filtering.** Client Array.filter is simplest but loses matches outside the returned page. Expose the existing declarative operation through the fluent builder. Validate in the actor even for hand-written IR.
2. **Activity.** Per-file requests from the model waste rounds and are difficult to replay. An indexed SQLite probe over the 16 largest matching directory names took 478 ms on generation 1 for minimum mtime and newest path. Compute only for selected rows. Reconsider persisted rollups if repeated scans dominate.
3. **Help.** A larger permanent prompt could contain all methods, but would repeat fixture-only capabilities and drift from the schema. Reuse DocNode for the human console and the agent. Include one working example in the permanent prompt.
4. **UI.** An exact Markdown fence still requires the model to retype the IR. Pass the same validated tree from eval to the existing renderer instead. Use a single fetch for feedback and display. Keep layout and tile creation outside the model's authority.
5. **Evaluation.** Mocks cover deterministic safety and rendering. Actual Pi conversations are needed to measure API discovery. Keep the current round budget. Record first preview, total tool calls, errors, model usage and user-visible outcome. Repeat an equivalent question after revising the prompt or API. This is a small observational sample.

## Review and verification

Start at `ncdu-app/lib/components.js`, then follow `ir.js`, `disk.js` and `workbench.js`. Check the worker result in `ui/eval-worker.js` and page handling in `ui/agent.js` and `ui/tile.js`. Use the in-memory SQLite fixture to test membership before limit, sibling path boundaries, empty directories, ordering, grouped fields and rejected predicates. Exercise the staged browser with synthetic RPCs and the installed Slop app with fresh threads. Verify that a preview does not issue a write and replay does not re-fetch.

## Later

- Global activity ordering needs a measured scan-time storage plan.
- Automatic disk cleanup is outside the read-only product.
- Large-scale model comparisons would require repeated controlled trials and an inference budget.

## Implementation notes after the trials

- The worker records one proposal per eval, independently of other returned data. Use multiple blocks in one proposal. The page validates the proposal again, reads the bindings once and renders the same displayed slice that supplies feedback. The existing per-turn query budget also bounds work between directory lookups.
- An approved result carries the spec, visible table cells, generation and scan completeness. For oversized results the page drops the cell sample and extra output first, then the spec if necessary, preserving valid JSON within the existing 9,000-character allowance. Reopening a thread can render retained cells. Historical cells have no navigation or action handlers.
- Live table defaults depend on the query source. Directory paths lead to Navigator. Newest-file paths lead to Inspector. The owner can choose to save a query-backed tile. The model never receives the tile creation capability.
- [Conversation trials](../analysis/01-conversation-trials.md) records the paired prompts, negative results, changes and follow-up verification.
