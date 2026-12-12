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
ExternalSources: []
Summary: "Design ticket for a slop app that indexes a filesystem (ncdu-style, cached), exposes a fluent self-documenting JS API, and puts an LLM agent on top with a single eval() tool. v1 runs on a deterministic fake provider; a host-fs module is the deferred real-disk path."
LastUpdated: 2026-12-12T15:55:00-05:00
WhatFor: "Starting point for implementing ncdu-agent and for the slop platform discussion about host filesystem access."
WhenToUse: "Read before writing code in this repo or before proposing a slop-computer change."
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

**Platform finding (crux of this ticket).** slop's actor `fs` module is an in-memory
tree, never the host's disk (`pkg/actor/builtins.go:29-31`); `slop eval` and app verbs
have no filesystem either. So v1 uses a **deterministic fake provider** filling the same
SQL index a real scanner would (same seam, same contract, and it is what the tests need
anyway). Real disks need **one narrow slop change**: a `scoped` `hostfs` module plus a
server switch — design and cost in guide §9. No other slop change is required, and the
page runtime, agent, store and verb table stay as they are.

## Documents

- [design-doc/01 — intern guide](./design-doc/01-intern-guide-ncdu-agent-a-disk-usage-assessment-app-on-slop-with-a-fluent-js-api-and-a-single-eval-agent-tool.md)
  — platform orientation, limits, provider seam, index semantics, validity engine, API design, 14 examples simple→complex, the agent, phases P0–P8, testing, the slop-change verdict.
- [reference/01 — JS API reference](./reference/01-js-api-reference-the-ncdu-agent-grammar-components-fragments-doc-ir-mutations.md)
  — types, every verb, params, `fx` direct calls, `DocNode`, plans, fragments, proxy error catalogue, cost/cache rules, `toPrompt()`.
- [diary/01 — research diary](./diary/01-diary-research-and-design-of-ncdu-agent.md)
  — the evidence trail for the platform verdict.

## Key Links

- **Related Files**: See frontmatter RelatedFiles field
- **External Sources**: See frontmatter ExternalSources field

## Status

Current status: **active** — design complete and reviewed-ready; implementation not
started. Next: P0 (app skeleton) and P1 (fake provider + index).

Open questions for the human (guide §11): trash as the only destructive verb; one store
vs two; which six container formats get `truncated()` in P6.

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
- playbooks/ - Command sequences and test procedures
- scripts/ - Temporary code and tooling
- various/ - Working notes and research
- archive/ - Deprecated or reference-only artifacts
