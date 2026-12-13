---
Title: Authoring and exporting disk reports
Ticket: NCDU-007
Status: active
Topics:
    - disk-usage
    - slop
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/ui/agent.js
      Note: Agent lifecycle and prompt
    - Path: repo://ncdu-app/ui/threads.js
      Note: History and confirmed downloads
    - Path: repo://private-app/worker.py
      Note: Private staging
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-12T21:30:22.58097817-05:00
WhatFor: ""
WhenToUse: ""
---

# Authoring and exporting disk reports

## Purpose and supported input

A private ncdu user asks for a disk analysis with named files, measured space, uncertainty, a graph, a process diagram and actionable recommendations. The workbench must display a useful report and let that person keep it in Markdown, HTML or PDF. The model can already request metadata and grouped aggregates. What is missing is a durable document the owner can read and export independently of the chat.

The input is one completed assistant Markdown text segment in a private Slop conversation. A first-level ATX title and fenced Mermaid figures signal a report. A compact export affordance also accepts a completed prose answer without a report title. Use ordinary Markdown headings, paragraphs, emphasis, code, tables, lists and block quotes. Supported visual examples are Mermaid flowcharts, sequence diagrams and `xychart-beta` bar and line plots. The report is a snapshot of what the assistant wrote. Its generation, scope and evidence come from the agent's approved calls. It may include sensitive paths. No code can infer that prose is factually correct from its Markdown syntax alone.

A user can ask for a report normally or use **Write report** to stage an editable question. The question should state scope and generation, distinguish apparent and allocated size, note partial coverage or hard-link accounting, provide measured file examples and prioritize reversible review with evidence. The agent should explicitly qualify missing facts. It cannot inspect file contents. This change neither reads additional metadata automatically nor makes recommendations executable.

## Design

The existing Slop conversation database records ordinary assistant text. Keep that text as the sole source of a report. An additional tool with a long JSON string would require escaping an entire document, an extra model step and new rules for replaying its input. The existing `ui.report` helper targets saved tile specifications and is outside the model's read-only permissions. Leave it alone. Reuse `startTurn` for both live and historical answers. A model does not need any new grant.

```mermaid
flowchart TD
  A[Ask for a report] --> B[Existing read-only eval and review]
  B --> C[Assistant Markdown in the ordered timeline]
  H[Reopened transcript] --> C
  C --> D[Completed report panel]
  D --> E[Markdown source]
  D --> F[Static Markdown rendering]
  F --> G[Mermaid worker and local PNG figures]
  G --> I[Standalone HTML]
  G --> P[PDF with text and embedded figures]
  E --> S[Owner clicks and Slop confirms download]
  I --> S
  P --> S
```

### What gets exported

Only the chosen answer text enters the renderer. The question, reasoning fields, tool inputs, raw results, other turns and unsent text remain outside it. The existing Actions transcript export has a different purpose. Never run a binding when rendering or replaying a report. During streaming continue to show text. Only materialize rich figures when the segment is complete. For truncated or stopped output, preserve the visible answer and identify it as incomplete. Users can inspect and download the Markdown even if a diagram was invalid.

- **Markdown** preserves authored source and standard Mermaid fences for editors such as Obsidian. A text download is untrusted source. Open it with active content and remote resources disabled.
- **HTML** contains a title, embedded styles, inert text, tables and embedded PNGs. Use a restrictive content security policy. It works offline without Slop, scripts, external assets or model access.
- **PDF** uses the same static document, locally bundled fonts, repeated table headers and embedded figures. Keep prose searchable and allow multiple pages. A print dialog is a poor fit for a sandboxed app that must use the existing confirmed download capability.

### Rendering and trust

Use the private staging step in `private-app/worker.py` to build the report scripts into the published bundle. A browser build probe with esbuild produced approximately 100 KB of Markdown code, 1.56 MB of diagram code and 1.76 MB of PDF and conversion code. Load the heavier renderers only when used. A CDN would disclose requests and break offline export. The existing Markdown helper in `ncdu-app/lib/md.js` is for interactive chat fragments, including live cards and app navigation. A report needs nested Markdown, static tables and consistent print conversion. Use markdown-it for that separate document, with HTML and active link/image parsing disabled. Use html-to-pdfmake and pdfmake for pagination and text instead of maintaining a PDF writer.

Use beautiful-mermaid in a worker, with no agent or actor access. Its output can include an external font import. Strip it and consume the output only as an image, never as markup inserted into the page. Rasterize with the browser canvas, then put the resulting PNGs in the HTML and PDF. Keep the figure source available with a visible diagnostic when rendering fails. Diagram input is untrusted. Reject active directives and references, bound work and terminate slow rendering. A local probe measured 117 ms for a cold simple flowchart and 3 ms for a following chart. Use the existing 3,500 ms query budget as a generous per-figure deadline. Bound figures per document by the workbench's eight-block ceiling. Use the existing 9,000-character result allowance for an individual diagram. Fit each image within an A4 page at 150 dots per inch, about 1240 by 1754 pixels. This bounds canvas memory independently of coordinates in the source. Slop enforces a 50 MiB download limit.

Keep report generation within the existing private page. Bundle only the application code and its required local dependencies. No raw profile assets, browser credentials, transcript database or scan output belong in the staged directory. Issue `downloads.save({filename,data})` from an explicit viewer action with a safe basename and fixed extension. A model message cannot trigger a save. Do not grant host filesystem write access or change the eval allowlist.

### Integration points

| Path | Change |
|---|---|
| `ncdu-app/ui/agent.js` | Private instructions, draft control, report selection from the final answer, and replay integration |
| `private-app/reports/` | Markdown renderer, Mermaid worker, standalone HTML, PDF conversion and UI |
| `private-app/worker.py` and package manifest | Build and stage local browser scripts with pinned dependencies |
| `private-app/check-ui.cjs` and browser checks | Check report selection, inert content, rendering and consent without sending existing conversations to a provider |
| `private-app/README.md` | Authoring format, download behavior, privacy and deployment |

```text
on turn completion or transcript restore
    select the final authored text, excluding tools and thinking
    attach a document panel for reports and an export option for prose
    build static document on demand
    replace supported diagrams with bounded images, retain failed source
on an explicit format choice
    derive source, static HTML or PDF from that document
    ask the existing Slop download capability to save it
```

## Verification

1. Reproduce an offline synthetic report containing measured paths, estimates, caveats, recommendations, a bar chart, a flowchart, a table and code. Inspect the rendered figures and the PDF pages. Extract PDF text and compare key facts across all formats.
2. Use adversarial Markdown, SVG-like text, broken figures and long paths. Verify that the document does not run code, fetch external content or call the actor. Check history replay, interrupted turns, an unavailable or declined download and a subsequent retry.
3. Run the staged workbench tests, existing application tests and browser integration. Test the private deployment with an invented report question. Keep existing transcripts and the disk grant intact.

## Implementation findings

The library returned an empty chart for missing measurements and generated invalid coordinates for a nonnumeric series. Its public parser does not expose the XY chart type. Before calling the existing layout implementation, the worker now checks for numeric series with a common length and one value per category. For nonnegative bars the worker supplies a zero-based range if absent. Explicit ranges must start at zero and cover the supplied values. With 85 and 42 MiB the first tick moved from 40 to 0. These checks protect the visual representation. Only comparison with measured rows can establish whether the agent quoted them accurately.

The [diary](../reference/01-implementation-diary.md) records the live test sizes, failures and changes on snapshots 14 and 15. The [live test](../scripts/01-live-report.py) uses Slop's save dialog, a synthetic fixture and optional model sampling. The staged agent test separately verifies ordered answer selection, history playback and draft handling.

## Later

- Add a report library only if per-thread history becomes insufficient for discovery.
- Add server-verified numeric citations if future requirements demand independently checked claims.
- Add fonts for scripts outside the bundled font's coverage when the needed languages and distribution rights are known.
