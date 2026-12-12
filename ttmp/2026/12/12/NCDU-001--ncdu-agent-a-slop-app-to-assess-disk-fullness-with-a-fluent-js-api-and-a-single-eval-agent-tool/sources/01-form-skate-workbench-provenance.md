---
Title: 'Source: form-skate-workbench-full.zip (layout reference for design-doc 02)'
Ticket: NCDU-001
Status: active
Topics:
    - ui
    - agent
DocType: reference
Intent: short-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Provenance record for the layout/agent reference the requester named: exact archive path, size, sha256, the files cited with line counts, and the decision not to vendor the code into this ticket."
LastUpdated: 2026-12-12T16:25:00-05:00
WhatFor: "Reproducing the reference analysis in design-doc/02 and re-checking line citations later."
WhenToUse: "When reviewing or revising design-doc/02, or when the zip is no longer on the machine."
---

# Source: form-skate-workbench-full.zip

## What the requester named, and what exists

The request said "inspired by `~/Downloads/form-skate-workbench-full(2).zip`". No file
with that exact name exists on this machine. The plain name does:

| Field | Value |
|---|---|
| Path | `/home/manuel/Downloads/form-skate-workbench-full.zip` |
| Size | 5,659,421 bytes |
| sha256 | `f2f6dfb205ecc11519ce5a08010f92ff534504050c19d32e6907d3a2b487d7e1` |
| Entries | 263 files, one top-level directory `formskate/` |

Related archives in the same directory (not used for this guide, listed so nobody
re-downloads them): `form-skate-workbench-design-system.zip` (1,452,330 bytes),
`form-skate-agent-design-system.zip` (394,459 bytes), `form-skate-stage-design-system.zip`.

## Decision: no vendoring

The archive is **not** copied into this ticket, and no file outside this repository was
modified. Reasons:

- The guide only needs the *shapes* of five files; the archive is 20 MB extracted.
- Line citations are only meaningful for a frozen artifact, and the sha256 above is the
  frozen artifact. Copying the code would suggest we own it and would drift.
- The repository rule for this ticket is: work only inside this repository. Reading an
  archive to analyse it does not change that.

## Files cited by design-doc/02

Line counts and sizes as read during the analysis (sha256 above):

| Path inside the archive | Lines | Bytes | Cited for |
|---|---|---|---|
| `formskate/app/ui/dock.jsx` | 176 | 12,338 | layout tree, `normalize`, move/split/join |
| `formskate/app/ui/app.jsx` | 150 | 14,198 | `LAYOUTS`, `KNOWN`, `NEAR`, focus requests, view registry |
| `formskate/app/ui/agent.jsx` | 217 | 20,643 | `eval`, `yaml()` results, read-only/ask modes, transcript |
| `formskate/app/markdown.js` | 158 | 9,912 | `lab:` links, fenced `svg` figures |
| `formskate/app/host.js` | 463 | 36,024 | `link()` dispatch table; `labScope` (the eval scope) |
| `formskate/app/ui/panels.jsx` | 375 | 36,412 | `ResultTable`, `meanBy`, `Scatter` |
| `formskate/app/ui/common.jsx` | 79 | 5,386 | `useHost`, `useFocus`, small controls |
| `formskate/content/docs/00-workbench-tour.md` | 63 | 4,788 | the user-facing description of tiles and views |

## What we take, at a glance

- the two-node layout grammar (`tile`, `split`) and `normalize()` as the invariant restorer;
- focus requests instead of direct layout mutation from outside `App`;
- `LAYOUTS` (named arrangements) and `NEAR` (adjacency for new tabs);
- one `eval` tool with formatted (not stringified) results and a bounded output;
- markdown as the agent's answer channel, with links and fenced blocks as the escape into
  live UI;
- rows → table + small plot (`ResultTable`/`Scatter`) as the "stats" primitive.

## What we deliberately do not take

- `localStorage` layout persistence → a per-viewer document with a `{self}` rule;
- dropping unknown views in `normalize` → parking;
- the agent editing code → the agent creating tile documents;
- implicit x/y guessing in charts → explicit `map` field bindings in the spec.
