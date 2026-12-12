---
Title: 'ncdu-agent: a slop app to assess disk fullness, with a fluent JS API and a single eval() agent tool'
Ticket: NCDU-001
Status: active
Topics:
    - slop
    - disk-usage
    - js-api
    - agent
    - filesystem
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: abs:///home/manuel/Downloads/form-skate-workbench-full.zip
      Note: Layout and agent reference archive analysed for design-doc 02 (sha256 f2f6dfb2…87d7e1); not vendored
    - Path: abs:///home/manuel/code/wesen/slop-computer/apps/bench/app.js
      Note: prior art - defineAPI, signature checking, eval worker pool, single-eval system prompt
    - Path: abs:///home/manuel/code/wesen/slop-computer/apps/bench/sandbox.js
      Note: QuickJS-in-worker eval sandbox with a host-call bridge
    - Path: abs:///home/manuel/code/wesen/slop-computer/pkg/actor/actor.go
      Note: TurnLimit 5s, IdleTimeout 60s, CallTimeout 60s; the limits that force an incremental scanner
    - Path: abs:///home/manuel/code/wesen/slop-computer/pkg/actor/builtins.go
      Note: actor module registration; fs is an in-memory tree, never the host disk
    - Path: abs:///home/manuel/code/wesen/slop-computer/pkg/actor/catalog.go
      Note: module classes (data/own/scoped/trusted) and the Module extension point for a future hostfs
    - Path: abs:///home/manuel/code/wesen/slop-computer/pkg/doc/topics/31-capability-agent.md
      Note: the agent capability contract (tools run in the page, registered at open)
    - Path: abs:///home/manuel/code/wesen/slop-computer/pkg/doc/topics/40-actors.md
      Note: the actor contract and module catalogue
    - Path: repo://ncdu-app/scripts/local-up.sh
      Note: one-command local deployment with isolated credentials
    - Path: repo://ncdu-app/ui/eval-worker.js
      Note: the agent's eval scope (fx, verify, explain, ui)
ExternalSources: []
Summary: Design ticket for a slop app that indexes a filesystem (ncdu-style, cached), exposes a fluent self-documenting JS API, and puts an LLM agent on top with a single eval() tool. The UI is a workbench dock of tiles, and the agent can generate tiles/reports and inline chat cards from a versioned UI DSL. v1 runs on a deterministic fake provider; a host-fs module is the deferred real-disk path.
LastUpdated: 2026-12-12T16:40:00-05:00
WhatFor: Starting point for implementing ncdu-agent (engine and UI) and for the slop platform discussion about host filesystem access.
WhenToUse: Read before writing code in this repo or before proposing a slop-computer change.
---

# ncdu-agent: a slop app to assess disk fullness, with a fluent JS API and a single eval() agent tool

## Overview

Build a web UI (a slop app) that answers *why is my disk full, and what on it is real?*
Three layers, each usable on its own:

1. A **cached size index** of a filesystem, `ncdu`-style: apparent vs allocated bytes,
hardlinks counted once, sparse files flagged, unreadable directories recorded.
2. A **fluent JS API** over that index: composable components, build-time and runtime
lambdas, an IR/DAG with structural-hash caching, parameters rendered as sliders,
fragments for extending components, proxy-based diagnostics, and a `doc()` protocol
(`doc()`, `doc({})`, `doc(fn)`) that feeds the UI, autocomplete and the model.
3. An **agent** whose only tool is `eval(code)`, running against that API inside a
QuickJS worker on the page.
4. A **workbench UI**: a dock of tiles (tabs, draggable gutters, splits, per-viewer
layout) plus a versioned tile/UI DSL, so the agent can create durable tiles and reports,
or render a live card inline in the chat - every number bound to a query.

**Platform finding (crux of this ticket).** slop's actor `fs` module is an in-memory
tree, never the host's disk (`pkg/actor/builtins.go:29-31`); `slop eval` and app verbs
have no filesystem either. So v1 uses a **deterministic fake provider** filling the same
SQL index a real scanner would (same seam, same contract, and it is what the tests need
anyway). Real disks need **one narrow slop change**: a `scoped` `hostfs` module plus a
server switch — design and cost in guide 01 §9. No other slop change is required, and the
page runtime, agent, store and verb table stay as they are.

## Documents

- [design-doc/01 — intern guide](./design-doc/01-intern-guide-ncdu-agent-a-disk-usage-assessment-app-on-slop-with-a-fluent-js-api-and-a-single-eval-agent-tool.md)
  — the engine: platform orientation, limits, provider seam, index semantics, validity engine, query API design, 14 examples simple→complex, the agent, phases P0–P8, testing, the slop-change verdict.
- [design-doc/02 — layout, tiles, generative UI](./design-doc/02-intern-guide-the-workbench-layout-tiles-and-generative-ui.md)
  — the surface: the form-skate-workbench dock, layout as a document, the Tile DSL, the renderer pipeline, reports, agent tile creation, inline chat cards, phases P4.5–P9.
- [reference/01 — JS API reference](./reference/01-js-api-reference-the-ncdu-agent-grammar-components-fragments-doc-ir-mutations.md)
  — types, every verb, params, `fx` direct calls, `DocNode`, plans, fragments, proxy error catalogue, cost/cache rules, `toPrompt()`.
- [reference/02 — tile & UI DSL reference](./reference/02-tile-ui-dsl-reference.md)
  — layout invariants, spec schema, all 16 block kinds with caps, binds, selectors, formats/tones, validation codes, `ncdu:` links, inline fences, fragment rules.
- [sources/01 — form-skate-workbench provenance](./sources/01-form-skate-workbench-provenance.md)
  — exact archive, sha256, cited files with line counts, and why it is not vendored.
- [design-doc/03 — does expanding hostfs work?](./design-doc/03-hostfs-module-design-and-expansion-analysis.md)
  — the real-disk module: grant mechanics verified against the source, a walk-batch API instead of a Node-fs mirror, confinement, limits, nine tests, and what it cannot fix.
- [playbooks/01 — handoff](./playbooks/01-handoff.md)
  — start here to continue: what runs, one-command local setup, the inventory, what is unfinished, open decisions, and the traps.
- [reference/03 — does this need slop changes?](./reference/03-slop-change-requests.md)
  — the answer with evidence: one required change (`hostfs`) for real disks, four small optional asks, and what needed nothing.
- [diary/01 — research diary](./diary/01-diary-research-and-design-of-ncdu-agent.md)
  — the evidence trail for the platform verdict, guide 02, and steps 8–13 of the build.

## Key Links

- **Related Files**: See frontmatter RelatedFiles field
- **External Sources**: See frontmatter ExternalSources field

## Status

Current status: **active** — **implemented and running**. `ncdu-app/` is a working slop
app: the fake provider seeds a 1,094-file / 117 GB generation, the query API and its
cache are live, the dock renders, the eval sandbox answers, `ui.tile(...)` docks a
generated tile, and inline chat cards hydrate. 64 node tests pass.

**Local only.** `bash ncdu-app/scripts/local-up.sh` deploys to the local server
(`http://slop.localhost:18300`, live host `apps.localhost:18300`) with an isolated
credentials file; the remote test stores were deleted. The local server runs `--llm pi`, so
the agent is real there. Screenshots: `ncdu-app/docs/screenshots/`.

Not done yet: real disk reads (blocked on the `hostfs` module, specified in design-doc 03),
duplicate detection, a plan that actually moves bytes, block-kind fragments, and the
Playwright suite. See `tasks.md` and `playbooks/01-handoff.md`.

A deep-dive project report for the Obsidian vault is committed in `go-go-parc` as
`Projects/2026/12/12/PROJECT REPORT - NCDU-001 - Disk usage assessment on slop`.

Open questions for the human: trash as the only destructive verb; which six container
formats get `truncated()` next; whether an idempotent `ui.tile` (same owner + title →
update) may overwrite a tile a person made by hand.

Answered by building it (guide 02 §14): a per-person document is `layout/{self}`, guests
cannot write one (localStorage fallback), and the visitor id comes from `user.me()`.

## Topics

- slop
- disk-usage
- js-api
- agent
- filesystem

## Tasks

See [tasks.md](./tasks.md) for the current task list.

## Changelog

See [changelog.md](./changelog.md) for recent changes and decisions.

## Structure

- design/ - Architecture and design documents
- reference/ - Prompt packs, API contracts, context summaries
- sources/ - External material analysed (provenance, not vendored code)
- playbooks/ - Command sequences and test procedures
- scripts/ - Temporary code and tooling
- various/ - Working notes and research
- archive/ - Deprecated or reference-only artifacts
