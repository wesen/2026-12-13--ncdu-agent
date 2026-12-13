---
Title: Transcript findings and agent interaction design
Ticket: NCDU-010
Status: active
Topics:
    - chat
    - agent
    - js-api
    - ui
    - slop
DocType: analysis
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/lib/components.js
      Note: Filter and source normalization
    - Path: repo://ncdu-app/ui/agent.js
      Note: Live stream and completion
    - Path: repo://ncdu-app/ui/eval-worker.js
      Note: Date and metadata helpers
    - Path: repo://ncdu-app/ui/threads.js
      Note: Transcript exports and history
    - Path: repo://private-app/check-ui.cjs
      Note: Bundled regression coverage
    - Path: repo://private-app/reports/reports.mjs
      Note: Viewer report index
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-13T10:37:52.881532468-05:00
WhatFor: ""
WhenToUse: ""
---

# From a disk query to a report that can be cited

## What the transcript showed

I matched the opening words “Report of stuff we could” in the home profile’s Slop timeline. The session had two user requests. The second asked whether the agent needed to continue. Both runs ended with a Markdown report and the reason `max_rounds`. Each consumed 24 eval calls. A terminal answer may be a useful report even when Slop marks it truncated. A view that accepts only untruncated answers would hide both examples.

I counted one `ChatFrontendToolCall` result for each distinct call ID, paired with the input from `ChatToolCall`, in creation order. Counting both event types as calls would double the estimate. These are observations from this session. Neither the underlying home paths nor a copy of the private transcript belong in the working tree.

| Observed calls (one-based across the session) | Mechanism | Change |
| --- | --- | --- |
| 1 and 2 | The first call returned an object containing three unresolved promises. The second awaited them individually. | Provide `return fx.overview()` for the three read-only queries together. The worker already awaits a top-level return. |
| 3, 5, 6, 16 | Activity queries hit `turn took longer than 5s`. A small result page can cover a very large descendant set. | Separate ranking from enrichment. Use one focused path when a broad enrichment times out. Keep the host deadline. |
| 14, 29, 30 | `files(path)` silently discarded the path. Each requested an allocated-size sort and timed out. | Lower the path form through the existing `tree(path)` builder. Keep `files()` for all entries. A subtree can still be expensive. |
| 19–21 | Two-argument equality failed, then `"="` failed, then `"eq"` succeeded. | Normalize both natural spellings to the existing `eq` node before validation. |
| Nine calls including 24 and 28 | The agent transcribed Unix timestamps into separate JS date and age calculations. | Use `fx.modified(seconds, asOfSeconds)` inside the projection. A common reference time makes comparisons reproducible. |

A modification time measures changes to file content. Old files can still be essential or regularly read. That is why the helper names the quantity days since modification. It cannot establish that deleting a file would be safe.

## Query recipes

```js
return fx.overview()
```

```js
const q = files("/demo/example").orderBy("alloc", "desc").limit(5)
const { rows } = await q.run()
return rows.map(({ path, alloc, mtime }) => ({
  path, alloc, ...fx.modified(mtime)
}))
```

```js
const q = dirs("/demo").where("depth", 2).orderBy("alloc", "desc").limit(5)
return q.run()
```

The simpler fix for an expensive query would be a longer deadline. That leaves the wrong source in place and blocks other requests longer. Fixing the source narrows both the query and the interpretation of the evidence. Activity still reads descendant metadata per directory in `lib/disk.js`. Precomputing per-directory activity would change the ingestion and storage contracts. This ticket leaves that decision to a separate measured investigation.

## UI and data ownership

- Use the viewer's retained turns as the report index. A persistent shared tile would copy private content into shared storage. A single dock view with a report selector can reopen both versions without creating another tile for each revision.
- Choose the final text following the final tool. Never execute old previews when reading a report. Show a visible partial label for interrupted or truncated replies. A live completion may open the view. Background history indexing must preserve focus.
- Fold each thinking part on the transition to final. Preserve later user toggles. Format only for presentation and keep approval and execution bound to the original input.
- Keep one projection for Markdown downloads, JSON downloads and copying. Exclude executor data. Include thread ID, dates, title, effort, round number, run ID and tool call identifiers where available. Give individual tool input and output separate copy controls so pasted code is runnable.
- Test with a saved report, two versions of a live report, incomplete JavaScript, HTML-looking paths and a denied clipboard write. The source of the recording is Slop's viewer-specific timeline. The UI never needs direct database access.
