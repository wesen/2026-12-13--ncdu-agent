# Changelog

## 2026-12-12

- Initial workspace created

## 2026-12-12

Created NCDU-001: intern guide, JS API reference and research diary for a slop-hosted disk-usage assessment app. Established that actor fs is in-memory only (no host disk), so v1 uses a deterministic fake provider behind a provider seam; a future scoped hostfs module is the real-disk path.

### Related Files

- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ttmp/2026/12/12/NCDU-001--ncdu-agent-a-slop-app-to-assess-disk-fullness-with-a-fluent-js-api-and-a-single-eval-agent-tool/design-doc/01-intern-guide-ncdu-agent-a-disk-usage-assessment-app-on-slop-with-a-fluent-js-api-and-a-single-eval-agent-tool.md — Main design and implementation guide
- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ttmp/2026/12/12/NCDU-001--ncdu-agent-a-slop-app-to-assess-disk-fullness-with-a-fluent-js-api-and-a-single-eval-agent-tool/reference/01-js-api-reference-the-ncdu-agent-grammar-components-fragments-doc-ir-mutations.md — API surface reference

## 2026-12-12

Added intern guide 02 (workbench layout, tile/UI DSL, agent-generated tiles and inline chat cards), a normative tile DSL reference, and a provenance record for the form-skate-workbench reference archive. Added phases P4.5-P9 to the task list.

### Related Files

- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ttmp/2026/12/12/NCDU-001--ncdu-agent-a-slop-app-to-assess-disk-fullness-with-a-fluent-js-api-and-a-single-eval-agent-tool/design-doc/02-intern-guide-the-workbench-layout-tiles-and-generative-ui.md — UI, layout and generative-UI guide
- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ttmp/2026/12/12/NCDU-001--ncdu-agent-a-slop-app-to-assess-disk-fullness-with-a-fluent-js-api-and-a-single-eval-agent-tool/reference/02-tile-ui-dsl-reference.md — Tile spec and block-kind reference

## 2026-12-12

Implemented ncdu-app and verified it on a live slop server: fake provider + index, query API with cache, actor actions, dock UI, tile renderer, eval worker sandbox, inline chat cards, tile creation from eval. Recorded five implementation findings in guide 02 §14 (document paths, guest {self}, user.me(), explain on cache hit, count() formatting) and fixed verdict semantics (absent magic is not broken for non-containers).

### Related Files

- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ncdu-app/actor.js — the server half — scan, queries, verify, tiles, plans
- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ncdu-app/ui/eval-worker.js — the eval sandbox
- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ncdu-app/ui/tile.js — the spec renderer

## 2026-12-12

Removed the remote test deployment (stores ncdu1/ncdudata and the /ncdu mount), deployed locally via scripts/local-up.sh, and ran the real agent (--llm pi) for the first time. Added fx/verify/explain to the eval scope, component-to-IR conversion in specs, and shorter names in proxy errors. Wrote reference/03 answering the slop-change question.

## 2026-12-12

Rebased slop-computer to 2c208c71 (PR #68, Slop Desktop + desktop capability) and analysed it: the file model is consent-per-file (openFile-only picker, no readdir/stat/walk), so the hostfs verdict is unchanged; but a desktop.js (tray index total, verify a dropped file, shortcut) needs no platform change, and web/desktop-api is prior art for the tile DSL (golden IR + simulator).

### Related Files

- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ttmp/2026/12/12/NCDU-001--ncdu-agent-a-slop-app-to-assess-disk-fullness-with-a-fluent-js-api-and-a-single-eval-agent-tool/reference/03-slop-change-requests.md — platform answer, now with the PR #68 section

## 2026-12-12

Answered 'would expanding hostfs work?' with a specification (design-doc 03: verified grant path, first scoped module, walk-batch API, confinement, nine tests, limits), added a handoff playbook, and published a textbook-style deep-dive report to the go-go-parc vault (commit c848b4d, pushed).

### Related Files

- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ttmp/2026/12/12/NCDU-001--ncdu-agent-a-slop-app-to-assess-disk-fullness-with-a-fluent-js-api-and-a-single-eval-agent-tool/design-doc/03-hostfs-module-design-and-expansion-analysis.md — the real-disk module specification
- /home/manuel/code/wesen/2026-12-13--ncdu-agent/ttmp/2026/12/12/NCDU-001--ncdu-agent-a-slop-app-to-assess-disk-fullness-with-a-fluent-js-api-and-a-single-eval-agent-tool/playbooks/01-handoff.md — continuation runbook
