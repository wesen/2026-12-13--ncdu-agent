---
Title: Downloadable disk analysis reports with graphs and diagrams
Ticket: NCDU-007
Status: complete
Topics:
    - disk-usage
    - slop
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ncdu-app/ui/agent.js
      Note: Turn completion and recorded reports
    - Path: repo://private-app/check-reports.py
      Note: Browser and file checks
    - Path: repo://private-app/reports/diagrams.mjs
      Note: Mermaid worker and chart validation
    - Path: repo://private-app/reports/document.mjs
      Note: Static Markdown and HTML
    - Path: repo://private-app/reports/pdf.mjs
      Note: Local PDF assembly
    - Path: repo://private-app/reports/reports.mjs
      Note: Request, prompt and export controls
ExternalSources: []
Summary: Report authoring in private ncdu with static diagrams, transcript replay and locally generated Markdown, HTML and PDF downloads.
LastUpdated: 2026-12-12T21:50:41.478425917-05:00
WhatFor: ""
WhenToUse: ""
---

# Downloadable disk analysis reports

The private ncdu agent can write a Markdown report with a file inventory, quantitative charts, decision diagrams and recommendations. Refresh snapshot 15, open **+ Thread** and click **Write report** to prepare an editable prompt. Review the measurements and confirm the desired format in Slop. Use **History** to export it again. See the [workbench guide](../../../../../private-app/README.md#write-and-download-a-report).

## Implementation and evidence

| Revision | Outcome |
| --- | --- |
| `78bb9d4` | Authoring and privacy decisions, rendering probes and acceptance criteria |
| `3843fe5` | Local static rendering, Mermaid worker, offline HTML and paginated PDF |
| `4d23e76` | Agent request, stream completion, historical reports and download controls |
| `729bb3c` | Chart validation, scale corrections, documentation and [live shell test](scripts/01-live-report.py) |

The staged agent tests and 70 app tests passed. Chromium opened the standalone document without external requests. The mounted shell produced all three files for a fixed fixture and for two model-authored reports from invented measurements. The agent retains its read-only tool permissions. The model trials used synthetic inputs through Slop's sample capability. No private scan rows were needed.

See the [design](design-doc/01-authoring-and-exporting-disk-reports.md), [implementation diary](reference/01-implementation-diary.md) and [tasks](tasks.md).
