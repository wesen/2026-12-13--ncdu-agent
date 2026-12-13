# Primary sources

Each path below is relative to a pinned Git tree. To retrieve it use `git -C <checkout> show <revision>:<path>`. The application commits are local. The fixture and its expected output contain synthetic metadata only.

- A — `/home/manuel/code/wesen/2026-12-13--ncdu-agent` at `bcee423b6e21b84581e2f30ad7b24c85e8cf7a5e`
- S — `/home/manuel/code/wesen/slop-worktrees/ncdu-hostfs` at `c55d87116bed828714ebbd0d783486b44b223e70`

| Tree | File | Evidence |
|---|---|---|
| A | `private-app/run.sh` | Profile lifecycle, model tiers, deployment and trust |
| A | `private-app/app.json` | Capabilities and private preference rules |
| A | `private-app/README.md` | Local operation and model consent |
| A | `private-app/actor.js` | Admin actions and alarm handlers |
| A | `private-app/worker.py` | Worker packaging for the private frame |
| A | `ncdu-app/lib/disk.js` | Generation state, accounting, SQL execution and enrichment |
| A | `ncdu-app/lib/ir.js` | Query node types, fields, comparisons and validation |
| A | `ncdu-app/lib/query.js` | SQL plan, literal path ranges and count semantics |
| A | `ncdu-app/lib/components.js` | Immutable query builder and lazy execution |
| A | `ncdu-app/lib/docs.js` | Runnable examples, topics and generated help |
| A | `ncdu-app/lib/spec.js` | Block schema, binding checks and display limits |
| A | `ncdu-app/lib/workbench.js` | Batched queries, saved queries and tile writes |
| A | `ncdu-app/ui/bridge.js` | Capability acquisition, mode selection, document handles |
| A | `ncdu-app/ui/agent.js` | Prompt, evaluation, review, previews and ordered painting |
| A | `ncdu-app/ui/eval-worker.js` | Evaluation scope, RPC and preview proposal |
| A | `ncdu-app/ui/tile.js` | Binding IDs, display projection and rendering |
| A | `ncdu-app/ui/threads.js` | Thread lifecycle, history, summaries and export |
| A | `ncdu-app/test/helpers/db.js` | In-memory database using application migrations |
| A | `ncdu-app/test/disk.test.js` | Directory accounting and cancellation examples |
| A | `private-app/check-ui.cjs` | Staged page with scripted model and actor replies |
| A | `ttmp/2026/12/12/NCDU-004--discoverable-disk-queries-and-live-agent-tile-previews/analysis/01-conversation-trials.md` | Recorded trial counts and timings |
| A | `ttmp/2026/12/12/NCDU-004--discoverable-disk-queries-and-live-agent-tile-previews/scripts/03-test-page.py` | Temporary bundle and disposable UI fixture |
| A | `ttmp/2026/12/12/NCDU-005--browse-and-reopen-agent-conversations/reference/01-implementation-diary.md` | History and access-control checks on snapshots 12 and 13 |
| S | `pkg/actor/hostfs.go` | Grant matching at module installation and use |
| S | `pkg/hostfs/root_linux.go` | Pinned directory and metadata acquisition |
| S | `pkg/doors/pages/agent.go` | View, grant and application checks |
| S | `pkg/doors/pages/agent/agent.go` | Service, authorization, inference and tool limits |
| S | `pkg/doors/pages/agent/meter.go` | Per-inference ledger accounting |
| S | `pkg/rt/rules.go` | Collection and viewer rule resolution |
| S | `web/runtime/src/agent.ts` | Agent API and send state machine |
| S | `web/runtime/src/chatapp/session.ts` | Stream, executor assignment and result delivery |
| S | `web/runtime/src/chatapp/timeline.ts` | Events, snapshots, answers and ordered parts |
| S | `web/runtime/src/db.ts` | Document snapshots and writes |
| S | `web/runtime/src/sample.ts` | One-shot generation and optional caching |
| S | `web/runtime/test/agent.test.ts` | Agent browser protocol tests |
| S | `pkg/host/agent_test.go` | Fake-model HTTP service integration test |
| S | `pkg/doc/applications/01-pinboard.md` | Slop app store, sample policy and mount command examples |
