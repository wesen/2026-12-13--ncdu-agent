# Tasks

## TODO
- [x] P0: app skeleton that activates (app.json, index.html, actor.js, sql/001) <!-- t:t9wu -->
- [x] P1: fake provider + ncdu-correct index (gen, hardlinks, sparse, errors) and alarm-driven incremental scan <!-- t:8d08 -->
- [x] P2: query actions q.run / q.explain / q_results cache keyed by IR+gen <!-- t:ps2a -->
- [x] P3: page API runtime (sources, filters, folds, order, limit, fx.*) with proxy diagnostics <!-- t:bfjd -->
- [x] P4: documentation system (DocNode, doc(), doc({}), doc(fn), params(), fragment(), reference generation) <!-- t:ajgp -->
- [ ] P5: eval sandbox (QuickJS worker) + single eval() agent tool via claude.use('agent') <!-- t:ubd3 -->
- [ ] P6: validity engine (cost classes, findings table, truncation checks, two-pass duplicates) <!-- t:lh2h -->
- [ ] P7: mutations as plans (token, expect-drift check, ui.approve, audit documents) <!-- t:jccj -->
- [ ] P8: real-disk provider — hostfs slop module (deferred; design in guide §9) or sidecar fallback <!-- t:rxnm -->
- [ ] Turn guide §6 examples into golden fixture tests <!-- t:9ggj -->
- [ ] Decide the six container formats for truncated() and answer open questions in guide §11 <!-- t:978f -->
- [x] P4.5: dock shell — port dock.jsx tree/ops/normalize with parking, view registry, NEAR/LAYOUTS, layout document per viewer <!-- t:txl2 -->
- [x] P5: tile spec validator + Tile/Block renderer + first six block kinds + q.runMany <!-- t:magf -->
- [x] P5.5: remaining block kinds (tree, histogram, spark, timeline, treemap, verdicts, keyvals, query, actions) <!-- t:1hbv -->
- [x] P6: inline chat cards (stat/tile/query fences), ncdu: link dispatch, streaming guards <!-- t:6e18 -->
- [x] P7: agent tile creation — ui.tile/update/report in eval, actor tile.* actions, idempotent create, revert, prompt additions <!-- t:3mek -->
- [ ] P8: block-kind fragments + spec editor autocomplete from DocNode + layout presets <!-- t:7fe6 -->
- [ ] P9: hardening — golden specs, snapshot rendering, a11y, Playwright in the slop frame <!-- t:g6a4 -->
- [ ] Remaining for P7: exercise the real agent path (needs a model + LLM budget) end to end in the browser <!-- t:boj2 -->
- [ ] P6 remainder: duplicate detection (two-pass hash) and the cost-class budget inside verify() <!-- t:7i8e -->
- [ ] P7 remainder: make plan.apply actually move bytes once the provider owns a writable tree; today it writes the audit trail only <!-- t:8m15 -->
