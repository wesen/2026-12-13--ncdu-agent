---
Title: 'Handoff: continuing ncdu-agent'
Ticket: NCDU-001
Status: active
Topics:
    - slop
    - disk-usage
    - js-api
    - agent
DocType: playbook
Intent: short-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Everything a new engineer needs to continue: what runs today (verified), how to bring it up locally in one command, where each layer lives, what is deliberately unfinished, the open decisions, and the three documents to read in order."
LastUpdated: 2026-12-12T22:15:00-05:00
WhatFor: "Picking this up cold, without replaying the eight-hour build."
WhenToUse: "First hour on the ticket."
---

# Handoff: continuing ncdu-agent

You are taking over a working app and a design record that matches it. This document is
the shortest path to productive: what runs, how to start it, what is unfinished, and which
three documents to read.

Read in this order: `design-doc/01` (the engine), `design-doc/02` (the surface),
`reference/03` + `design-doc/03` (the platform question and the one change it needs).

---

## 1. What runs today

Verified on the local server `http://slop.localhost:18300` unless noted.

| Piece | Evidence |
|---|---|
| app activates, migrations apply, `setup()` seeds a generation | `slop app status ncdu` → `broken: ""`; `slop app logs ncdu` → `seeded generation 1 1094 files 117023115066 bytes` |
| index semantics (hardlinks once, sparse, unreadable dirs, rollups) | 8 tests in `ncdu-app/test/index.test.js`, run against hand-built trees |
| IR → SQL, with JS predicates after the SQL part | 10 tests in `test/query.test.js`, run against `node:sqlite` with the real migrations |
| result cache keyed by IR + generation | second identical `slop call ncdu1 q.run` → `cached: true` |
| fluent API, proxies, `doc()` in three forms, fragments | 14 tests in `test/components.test.js` |
| dock layout with parking | 11 tests in `test/dock.test.js` |
| tile spec validation (16 block kinds, all documented codes) | 12 tests in `test/spec.test.js` |
| markdown + inline fences + `ncdu:` links | 10 tests in `test/md.test.js` |
| validity checks | `slop call ncdu1 file.verify …` classifies all seven declared anomalies (truncated mp4/zip/gz/pdf, ext mismatch, zero-byte, sparse-is-fine) |
| the UI | guest sees the dock, treemap, Files slider, Inspector verify; screenshots in `ncdu-app/docs/screenshots/` |
| the real agent | signed in on the local server (`--llm pi`): top-5 query, integrity filter, a careful answer, and a tile created with `ui.tile` |

Test command: `cd ncdu-app && node --test 'test/*.test.js'` → **65 tests pass**.

## 2. Bring it up

```bash
bash ncdu-app/scripts/local-up.sh
# app:     http://apps.localhost:18300/ncdu
# sign in: http://slop.localhost:18300/_site/login?return=/ncdu   (jig@example.test on this machine)
```

The script reuses a local server already listening on 18300, logs in with an **isolated**
credentials file (`ncdu-app/data/creds.yaml`, gitignored), pushes, mounts, grants
`@guest view` + `interact`, and turns on the `sample` policy for members plus an LLM
budget for the admin email.

Loop while working:

```bash
cd ncdu-app && node --test 'test/*.test.js'      # seconds, no server
export SLOP_SERVER=http://slop.localhost:18300 SLOP_CREDENTIALS="$PWD/data/creds.yaml"
slop push . --store ncdu && slop app status ncdu1
slop app logs ncdu                                # activation + actor warnings
slop call ncdu1 scan.status '{}'
```

## 3. Where things are

```
ncdu-app/
  app.json                  capabilities, db rules 
  index.html                script order matters; classic scripts, no build
  actor.js                  scan, q.run/q.explain/q.runMany, file.*, tile.*, plan.*
  lib/    fake.js  index.js  query.js  ir.js  components.js  guard.js  docs.js
          spec.js  dock.js   md.js    fmt.js  pure.js
  ui/     bridge.js tile.js treemap.js views.js agent.js eval-worker.js
          layout.js main.js h.js styles.css
  sql/    001_index.sql 002_results.sql 003_findings.sql
  test/   6 suites + helpers/db.js (node:sqlite with the real migrations)
  scripts/local-up.sh
```

Four facts that save you an hour each:

- **No bundler.** Every file is a UMD wrapper: `module.exports` in the actor's `require`,
  `window.NCDU.*` in the browser. Add a file and add a `<script>` tag.
- **`lib/` must stay goja-compatible** if the actor requires it. No arrow functions with
  advanced syntax, no optional chaining, no `import`.
- **`ui/` never fetches.** `tile.js` receives data from one `q.runMany`; keep it that way
  or a generated tile stops being renderable in three places (dock, dialog, chat card).
- **The eval sandbox is a Worker** with an RPC bridge (`ui/eval-worker.js`): no DOM, no
  `claude`, only the API plus `fx`.

## 4. Deliberately unfinished

| Item | State | Where it is discussed |
|---|---|---|
| real disk reads | blocked on the `hostfs` module | `design-doc/03`, `reference/03` §1 |
| `plan.apply` moves bytes | it writes the audit trail and checks drift; it does not move anything | diary step 11 "warrants a second pair of eyes" |
| duplicate detection | specified (two-pass size → hash), not implemented | guide 01 §3.4, §6.10 |
| block-kind fragments | components have fragments; `blockKinds.define` exists in the spec doc only | guide 02 §9 |
| spec editor with autocomplete | `DocNode` is ready, no editor | guide 02 §10 P8 |
| golden specs / Playwright suite | planned | guide 02 §11 |
| the agent's spec authoring | works, but the model still picks weak selectors; prompt iterated three times | diary steps 13 |

## 5. Open decisions (and the default if you say nothing)

1. **`hostfs` vs sidecar.** `hostfs` is the right long-term shape; the sidecar
   (`use('fetch')`, 30 s / 10 MiB) reads a real disk tomorrow. Default: write `hostfs`
   if you can modify slop-computer, otherwise the sidecar.
2. **Guest `{self}` documents.** Guests cannot write their own layout document, so the
   layout falls back to `localStorage`. Default: keep the fallback; ask slop.
3. **`trash` as the only destructive verb.** Recommended; no `unlink` op exists.
4. **One store or two.** One (`ncdu` + instances) is what ships; a second "known-good
   corpus" store only if shared fixtures are wanted.
5. **Which container formats get `truncated()` next.** png, jpeg, gif, gzip, zip, mp4 are
   done in the fake provider's check table; others are `unknown`.

## 6. Traps that already cost time

- A slop document path is `<collection>/<doc>` (even segments) and a rule's `{self}` must
  be the last segment → the layout lives at `layout/{self}`, not `ui/layout/{self}`.
- `slop.visitor()` returns `{}`; use `(await claude.use('user')).me()`.
- A cached query must still return `explain`, or every "matched N" line breaks on the
  second view.
- A `count()` stat must not default to a bytes format.
- A non-container file with no magic is **not** broken; only extensions that promise a
  container must identify themselves.
- `check` is a reserved word in SQLite (`check TEXT` parses as a constraint).
- `fs_dirs` needed a `name` column because `DIR_COLS` selected one.
- `whereJs` predicates are evaluated in the actor with `new Function`; a slow one eats a
  5 s turn. The row budget is 250k.

## 7. Where the evidence lives

- `design-doc/01` — the engine, with the limits table and the example ladder.
- `design-doc/02` — the surface, with §14 recording the five claims the build corrected.
- `design-doc/03` — the hostfs specification and the answer to "would expanding it work".
- `reference/01` — the query API surface. `reference/02` — the tile DSL.
- `reference/03` — the platform asks, with file:line evidence and the PR #68 section.
- `diary/01` — steps 8–14: every failure, in the order it happened.
- `sources/01` — the form-skate-workbench provenance (sha256, cited files, no vendoring).

## 8. Working rules for this ticket

- Keep the app runnable at every commit: `node --test` before every push.
- Change the provider, not the layers above it. If a change reaches `query.js` or
  `components.js`, ask whether the provider contract is wrong instead.
- A number in the UI must have a query behind it; a new block kind must ship an example
  that a test runs.
- Record failures in the diary as they happen, with the exact message. The diary is the
  only place the eight-hour context survives.
