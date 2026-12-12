---
Title: 'Diary: research and design of ncdu-agent'
Ticket: NCDU-001
Status: active
Topics:
    - slop
    - disk-usage
    - js-api
    - agent
DocType: diary
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Chronological record of the research that produced the intern guide: what slop provides, what it does not, and why the fake-provider-first design follows."
LastUpdated: 2026-12-12T15:50:00-05:00
WhatFor: "Evidence trail for the design decisions in design-doc/01, especially the 'does slop need a change?' answer."
WhenToUse: "When reviewing or revising the design, or when resuming this ticket."
---

# Diary: research and design of ncdu-agent

## Step 1: Read slop's own documentation before designing anything

The request was to design an app for slop, so the first move was to read what slop says
about itself rather than guess from the name. `slop help --all` lists 45 pages; I dumped
the ones that define the platform (`slop-overview`, `building-apps`, `app-manifest`,
`page-runtime`, `actors`, `capability-*`, `app-verbs`, `deploying-apps`, `llm-backend-pi`)
into `/tmp/slophelp/` and read them.

### Prompt Context
**User prompt (verbatim):** "Create a new docmgr ticket to create a web UI with slop-computer (run `slop help --all`) and publish locally that has a JS API to access / compute file size (cached properly because it's expensive, think ncdu) and then is able to read those files and run other file operations to collect data to figure out their validity . Here are the guidelines for JS APIs:

Create a JS API based on a fluent builder pattern around a core grammar of composable components that can be customized with lambdas (that can be run at build time, but also at runtime depending on the component / grammar), with an IR / DAG pattern, or a more direct one (say, mutations) if used for runtime stuff like an agent interacting with the environment. You don't need to build your own parser or interpreter, JS even if not sandboxed is fine. The JS can define parameters (sliders, etc...). Implementation can use proxy objects to return better diagnostics when the API is used improperly. You can use 'fragments' to extend individual components methods / attributes.
Output only examples, from simple to complex, on how to manage this.

Also allow  different objects / constructs to take a doc() method with object doc({}) or doc(x => ...) in order to have dynamic docs, to do rich doc / highlights / autocomplete / etc..."

**Assistant interpretation:** Produce a ticket plus a detailed intern-facing design and
implementation guide for a slop-hosted disk-usage assessment app: cached size index,
self-documenting fluent JS API, single `eval()` agent tool, local publication, and an
explicit verdict on whether slop-computer itself must change.

**Inferred user intent:** Get a buildable blueprint and an early, evidence-backed answer
to the platform-capability question so the work is not started on a false assumption.

**Commit (code):** N/A — documentation ticket.

### What I did
- `slop help --all`, then individually: overview, building-apps, app-manifest,
  page-runtime, actors, capability-{agent,files,db,artifact,slop,downloads}, app-verbs,
  using-app-verbs, deploying-apps, llm-backend-pi, cli-reference-guide, recipes.
- Cross-checked every claim that mattered against the Go source in
  `/home/manuel/code/wesen/slop-computer`.

### Why
- The design hinges on three facts (what runs where, what authority it has, what limits
  apply). Guessing any of them would produce an unbuildable plan.

### What worked
- The help pages are accurate and unusually specific; `capability-agent` alone settles
  the whole tool-loop design (tools run in the page, fixed at `open`, routed to the
  in-flight message).

### What didn't work
- Nothing failed. Note that `slop docs` is a verb group for *documents*, not
  documentation — a trap the overview itself warns about.

### What I learned
- slop's nouns (store, app, snapshot, mount, level, grant, capability, policy, actor,
  verb) compose without exception across CLI, HTTP and eval.
- `window.claude` is the only door from a page; `claude.use(x) === null` means "off for
  this viewer", not "error".

### What was tricky to build
- Nothing built yet. The tricky part of reading slop is holding two authorities in mind
  at once: an actor writes **as the store** (db rules do not bind it) while an action
  *runs as its caller* (`ctx.visitor`, `requires`).

### What warrants a second pair of eyes
- Whether the `agent` + page-side `tools` arrangement is the right place for `eval()`
  (it is the only place tools may run), versus an actor `sample` loop.

### What should be done in the future
- Re-read `capability-agent` before P5; the tool lifecycle is easy to get subtly wrong.

### Code review instructions
- Read `design-doc/01-...md` §2 against `pkg/doc/topics/31-capability-agent.md` and
  `pkg/doc/topics/40-actors.md`.

### Technical details
- Help pages live in `pkg/doc/topics/*.md` and are embedded in the binary.

---

## Step 2: The filesystem question — evidence, then the decision

The centre of the request is reading real files. Before designing anything above it, I
checked whether a slop actor can touch the host disk. It cannot, in three independent
places. The user then clarified the intended fallback: build on a fake filesystem first,
which is what the tests would use anyway.

### Prompt Context
**User prompt (verbatim):** "if there is no fs for the host yet, then we will want to stick with a "fake" version (which we'd use anyway for testing) so that we can build out all the rest. we want to use claude.agent() as well."

**Assistant interpretation:** Confirm the host-fs gap, adopt a fake provider as the v1
seam, and make the agent capability (`claude.use('agent')`) part of the design rather
than only `sample`.

**Inferred user intent:** Unblock implementation of everything else; do not stall the
ticket on a platform change.

**Commit (code):** N/A.

### What I did
- `grep` for `fs` registration: `pkg/actor/builtins.go:29-31` — doc string says
  *"an in-memory tree the actor owns (never the host's disk); it follows the turn and
  empties on restart"*; implementation `pkg/actor/memfs.go` (524 lines).
- `pkg/jseval/worker.go:41-55` — eval workers are memory/CPU limited and expose only
  `slop.*` verbs.
- `slop help app-verbs` — verbs explicitly have no `fs`, `path`, `os`, `http`,
  `child_process` (`Invalid module`).
- Looked for a desktop build: `grep -ri "wails|tauri|electron"` → nothing; `go.mod` has
  no such dependency; no `slop desktop` command; the only "desktop" hits are
  `apps/catalog-desktop` (a UI style) and `doc/design/slop-v3.md`'s per-visitor *desktop
  forks* (stores, not OS windows).
- Collected the limits that would constrain any future host-fs module:
  `pkg/actor/actor.go:35-37` (`TurnLimit = 5s`, `IdleTimeout = 60s`,
  `CallTimeout = 60s`), and confirmed `TurnLimit` is overridable only in-process
  (`Manager.TurnLimit`), not from `slop.yaml`.
- Confirmed the extension point: `pkg/actor/catalog.go:27-33` defines the module classes
  (`data`, `own`, `scoped`, `trusted`) and `catalog.go:56-73` defines
  `Module{Name, Class, Doc, Config, TypeScript, Load}`; `slop app trust <app> <module>
  --config '<json>'` already grants and configures modules.

### Why
- If an actor *could* read the disk, the whole design would be simpler and the answer to
  the user's question would be "no change". It cannot, so the design needs a seam.
- The fake provider keeps the seam exercisable from day one: same rows, same scanner,
  deterministic fixture.

### What worked
- The module catalog is a clean, already-exercised extension point: a `hostfs` module
  registered beside `fs`, class `scoped`, config `{roots, readOnly, maxRead, cross}`,
  granted per app via `slop app trust`. That is a one-file change plus a server switch,
  with no changes to the page runtime, the agent, or the verb table.

### What didn't work
- Initial assumption (from the request's mention of "a desktop version") that a desktop
  shell existed in the repo. It does not: no Tauri/Electron/Wails, no desktop command.
  I searched `~/code/wesen/*slop*` and the repo's branches and found only UI styles and
  store-fork "desktops". This is recorded so the next person does not repeat the search.

### What I learned
- Class `own` modules (`fs`, `database`, `express`, `path`) are **on by default**; a
  grant only configures them. So "make `fs` real" would silently widen every app on
  every server — it is the one change that must *not* be made.
- A `scoped` module is exactly the intended shape for reaching outside a store: it needs
  a grant, and every call is a place to check.

### What was tricky to build
- Nothing built. The subtlety is architectural: even with `hostfs`, the 5 s turn limit
  means a walk cannot be a loop — it must be resumable and alarm-driven with a committed
  cursor. That is why the fake provider is not throwaway: the provider contract and the
  incremental scanner are identical in both worlds.

### What warrants a second pair of eyes
- Security review of the proposed `hostfs` config validation (absolute paths, cleaned,
  `..` rejected, symlink escape resolved before the root check, `readOnly` default true).
- Whether `cross` (device boundaries) should even be a config option, or always off.

### What should be done in the future
- Open a slop ticket for `hostfs` with the config and the failing test list; reference
  `pkg/actor/catalog.go` and `builtins.go` in it.

### Code review instructions
- `pkg/actor/builtins.go:24-33`, `pkg/actor/catalog.go:1-90`, `pkg/actor/actor.go:30-40`.

### Technical details
- Turn/timeout constants: `TurnLimit = 5 * time.Second`, `IdleTimeout = 60 * time.Second`,
  `CallTimeout = 60 * time.Second` (`pkg/actor/actor.go:35-37`).

---

## Step 3: Find the closest existing app and copy its shape, not its code

Before writing the guide I looked for prior art in the repo: an app that already gives an
agent a single code-running tool. `apps/bench` is exactly that, and it settled several
design questions (API table with signatures and docs, QuickJS sandbox, persistent scope).

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Ground the design in existing, working patterns inside
slop-computer rather than inventing new ones.

**Inferred user intent:** Reduce risk; make the guide reference real files an intern can
open.

**Commit (code):** N/A.

### What I did
- `apps/bench/app.json` — declares `db`, `user`, `sample` (with images), `agent`,
  `downloads`, and `slop.modules: ["workshop"]`.
- `apps/bench/app.js` (9,985 lines): `defineAPI(...)` at ~3410 with entries
  `{sig, doc, ret, run, internal, long}`, `parseSig`, `checkArgs`, `reference(notes)`;
  the eval worker pool at ~3700-3820 passing `api.names()`, `sigs`, `docs`, `long`,
  timeout clamped to `[1e3, 12e4]`.
- `apps/bench/app.js` system prompt at ~4003-4053: "You act through ONE tool, eval…"
  including the rule that code in a reply runs nothing.
- `apps/bench/sandbox.js` — QuickJS-WASM in a worker with a host-call bridge
  (`{type:"call"}` / `{type:"reply"}`), falling back to a plain worker.
- `apps/bench/actor.js` — a real actor (actions, SQL) to copy the wiring from.

### Why
- Reusing a proven pattern shortens P5 from "invent a sandbox" to "adapt one", and gives
  the intern a file to read instead of a paragraph to interpret.

### What worked
- The bench's `defineAPI` is a good *substrate*: we keep its signature checking and
  one-line reference generation, and add the fluent grammar, `DocNode`, params,
  fragments and proxies on top.

### What didn't work
- The bench's API is flat dotted names (`files.read`) which does not satisfy the fluent
  builder requirement; it cannot be adopted wholesale.

### What I learned
- A 16 k tool-result cap (server-side) plus an unbounded API list is a real trap; the
  API must bound lists **by construction** (`.top(n)`, `withTotal`). That became a core
  rule in the guide (§3.1 Rule 2, §5.9).

### What was tricky to build
- Nothing built yet.

### What warrants a second pair of eyes
- Whether to lift `apps/bench/sandbox.js` into a shared package or copy it into the app.
  Copying is faster; a shared package avoids drift. Recommend copying in P5 and
  revisiting after P7.

### What should be done in the future
- Ask whether slop ever plans to ship a first-class "page-side JS sandbox" helper, since
  both bench and ncdu-agent need it.

### Code review instructions
- `apps/bench/sandbox.js`, `apps/bench/app.js:3410-3475`, `apps/bench/app.js:3700-3820`,
  `apps/bench/app.js:4003-4053`.

### Technical details
- QuickJS is loaded via `getQuickJS()`; globals are enumerated from the created context
  to build the "known names" list used to improve unknown-name errors.

---

## Step 4: Write the guide and the API reference

With the platform facts settled, I wrote two documents: a narrative intern guide (what
the system is, why each layer exists, what to build in what order, plus the example
ladder) and a compact API reference (the surface to implement and the text the model
reads). Both are designed so that the *examples are the specification*: every example in
the guide is meant to become an executable fixture test.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Deliver the guide in the ticket and upload it to reMarkable.

**Inferred user intent:** A single artifact an intern can follow end to end, plus an
early answer on the platform change.

**Commit (code):** N/A.

### What I did
- `design-doc/01-intern-guide-ncdu-agent-…md` — 12 sections + 3 appendices: platform
  orientation with limits table, the filesystem evidence, the fake/real provider seam,
  ncdu-correct size semantics, the validity engine, the API runtime design, 14 examples
  from one line to a full investigation, the agent, phases P0–P8, testing, risks, the
  slop-change verdict.
- `reference/01-js-api-reference-…md` — types, every verb by kind, params, direct `fx`
  calls, the `DocNode` protocol (three forms), plans, fragments, the proxy error
  catalogue, cost/cache/serialization rules, `toPrompt()` format.

### Why
- Two audiences, two shapes: the guide teaches, the reference is looked up. Merging them
  would make neither good.

### What worked
- Answering "does slop need a change" with a table of three options, each with its exact
  cost, made the recommendation unambiguous: fake provider now, one-file `hostfs` module
  later, sidecar as a fallback that ships today.

### What didn't work
- No failures. The only rework was trimming an earlier draft that tried to specify the
  treemap renderer; that is a UI concern and belongs in a later ticket.

### What I learned
- The most valuable part of the API design is not the fluent surface but the
  **cost/`explain()`** contract: it is what makes an LLM's use of an expensive index
  safe and reviewable.

### What was tricky to build
- Keeping `doc()` honest: it must be derivable (so it never goes stale), authorable (so
  a saved view can explain itself), and dynamic (so a bound component documents its own
  bindings). Three forms, one type.

### What warrants a second pair of eyes
- The pure/each lambda boundary (§5.4): it is the one rule that, if violated, silently
  breaks caching and replay. Check that `pure()` really refuses closures.
- The mutation token/`expect` flow, for replay and drift safety.

### What should be done in the future
- Turn §6's examples into `test/golden/*.json` and run them against the fixture in P1–P6.
- Decide the six container formats for `truncated()` (open question §11).

### Code review instructions
- Read the design doc §9 first (the platform verdict), then §5–6 (the API), then the
  reference. Validate the example ladder for internal consistency: every verb used in
  §6 must appear in the reference §2–6, and every reference verb must have a cost class.

### Technical details
- N/A (documentation).

---

## Step 5: Read the layout reference (form-skate-workbench) and extract its grammar

The request added a second design axis: the UI should follow the layout of
`~/Downloads/form-skate-workbench-full(2).zip`, and the agent should be able to create
tiles with reports and stats — generative UI — or put them inline in the chat. Before
designing, I read that archive's UI files and extracted the parts that are actually
load-bearing.

### Prompt Context
**User prompt (verbatim):** "Ok, use a layout inspired by ~/Downloads/form-skate-workbench-full(2).zip and allow the agent to create tiles with reports and stats (generative UI, with a UI DSL) or inline in the chat.

Create  a detailed analysis / design / implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and technical. Store in the ticket and the nupload to remarkable.

commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)"

**Assistant interpretation:** A second intern guide, covering the dock layout, the tile/UI
DSL, agent-created tiles (reports, stats) and inline-in-chat rendering; stored in the
ticket, uploaded to reMarkable, with a detailed diary and periodic commits.

**Inferred user intent:** The UI is part of the deliverable, not an afterthought: the app
must feel like a workbench of movable panels, and the agent must be able to *compose*
views, not just answer in prose.

**Commit (code):** 684d691 — "NCDU-001: intern guide, JS API reference and research diary"
(checkpoint commit of step 4 before starting step 5).

### What I did
- The named file `form-skate-workbench-full(2).zip` does not exist; found
  `~/Downloads/form-skate-workbench-full.zip` (5,659,421 bytes, sha256 `f2f6dfb2…87d7e1`,
  263 files, one top dir `formskate/`). Extracted to a temp dir for reading only.
- Read `app/ui/dock.jsx` (176 lines), `app/ui/app.jsx` (150), `app/ui/agent.jsx` (217),
  `app/markdown.js` (158), `app/host.js` (463), `app/ui/panels.jsx` (375),
  `app/ui/common.jsx` (79), `content/docs/00-workbench-tour.md` (63).
- Recorded provenance, sizes and sha256 in `sources/01-form-skate-workbench-provenance.md`
  so the analysis is reproducible after the zip is gone.

### Why
- The requester said "inspired by", so the useful output is the *grammar*, not a port.
  Reading the smallest files first (dock, app, agent) gives the whole architecture quickly.

### What worked
- `dock.jsx` is 176 lines and contains the entire layout idea: two node kinds, six pure
  operations, and `normalize()` as an invariant restorer. That is portable as-is.
- `app.jsx:39-49` shows the focus-request indirection (something asks; `App` decides
  open-or-activate) — exactly the shape needed for an agent that wants to open a tile
  without owning the layout.
- `host.js:358-402` is a `switch` over a URL verb table — a dispatch-table DSL that a
  model can write in markdown. `markdown.js:37-50` already renders fenced `svg` as a
  figure, i.e. inline generative UI with one content type.
- `panels.jsx:333-375` (`ResultTable` + `Scatter`) is the "rows → table + small plot"
  primitive we need for stats, and it is ~45 lines.

### What didn't work
- No failure. One correction: I first estimated `markdown.js` at ~200 lines and the tour
  doc at 90; the real counts are 158 and 63. Fixed in design-doc 02 §2 before committing.

### What I learned
- The reference's layout persistence is `localStorage`; slop gives us something better —
  a document per viewer with a `{self}` rule — which also lets the agent *read* the
  layout (to decide where a tile would land) without writing it.
- `normalize()` drops unknown views. That is fine for a static `KNOWN` list and wrong for
  dynamic tile ids that may be in flight. Parking is the needed change.

### What was tricky to build
- Nothing built. The subtlety is separating "presentation the model writes" (a fenced
  inline block) from "state the model creates" (a tile document): conflating them gives
  either unpersisted reports or chat full of permanent panels.

### What warrants a second pair of eyes
- The decision that `normalize` parks instead of drops: it changes a proven function, and
  a bug there loses a user's layout.
- Whether inline cards should be able to trigger plans (I said no: plans from a card go
  through the same approval sheet, and inline cards only link).

### What should be done in the future
- Port `dock.jsx` behaviour tests first (12 operation cases) before touching the code.

### Code review instructions
- Compare design-doc 02 §2.1–2.5 against the cited line ranges in the archive; the
  claims are meant to be checkable one-by-one.

### Technical details
- Archive: `/home/manuel/Downloads/form-skate-workbench-full.zip`, no vendoring (see
  `sources/01-form-skate-workbench-provenance.md` for the rationale).

---

## Step 6: Design the tile/UI DSL and write intern guide 02 + the DSL reference

The design question was how a model can safely produce UI. The answer has three parts: a
versioned, bounded **spec** (JSON only, every number bound to a query), a **registry** of
block kinds each carrying a `DocNode` (so the same docs feed the UI, autocomplete and the
model), and a **two-path creation model** — fenced blocks for "look at this now", tile
documents for "keep this".

### Prompt Context
**User prompt (verbatim):** see Step 5.
**Assistant interpretation:** Write the second guide with prose, bullets, pseudocode,
diagrams, API and file references; make it intern-ready.

**Inferred user intent:** A buildable blueprint for the generative-UI half of the app,
consistent with guide 01.

**Commit (code):** the commit that follows this step (see the ticket log).

### What I did
- `design-doc/02-intern-guide-the-workbench-layout-tiles-and-generative-ui.md`: 13
  sections + 3 appendices — the reference anatomy, what to copy/change, the layout model
  (types, tree drawing, persistence as a document, parking, focus requests), the Tile DSL
  (principles, shape, bindings, 16 block kinds, formats/tones, refresh, validation codes),
  the rendering pipeline, reports, agent creation (authority, API, prompt, revert), inline
  chat (fences, links, streaming), fragments, phases P4.5–P9, tests, risks, references.
- `reference/02-tile-ui-dsl-reference.md`: the normative spec — layout invariants, every
  block field with caps, bind forms, selector grammar, format/tone vocabularies,
  validation codes with message skeletons, the `ncdu:` link table, inline fence rules, the
  `DocNode` contract for specs, fragment rules.

### Why
- Splitting "teach" (guide) from "look up" (reference) worked for the query API; the same
  split works here, and the reference doubles as the source for `ui.specDoc()`.

### What worked
- Making `bind` mandatory turned out to be the design's spine: it forces every visible
  number to have a query, which gives explanation, caching, and citation for free.

### What didn't work
- A first draft let blocks choose x/y automatically like the reference's `ResultTable`.
  That guesses wrong on mixed row types, so charts now take an explicit `map`.

### What I learned
- The 16,000-character tool-result cap and the 5 s turn limit push in the same direction
  as good UI design: aggregate server-side, cap rows, and show the query instead of the
  data.

### What was tricky to build
- The inline path: a fence must render before the message finishes streaming, but must
  never render a half-table. The resolution is a state machine over fences (skeleton →
  parse → validate → hydrate by body hash).

### What warrants a second pair of eyes
- The `bad_template`/`{{row.field}}` grammar: it must stay a lookup, never grow into an
  expression language.
- Idempotent `ui.tile` (same title + same IR ⇒ update): convenient, but it means a model
  can silently overwrite a tile it did not create. Confirm the ownership check.

### What should be done in the future
- Commit golden specs for the four tiles named in guide 02 §11 before P5.5.

### Code review instructions
- Read design-doc 02 §4–§8 with `reference/02` open beside it; every block kind in §4.4
  must have a matching section in the reference, and every validation code in §4.7 must
  exist in reference §7.

### Technical details
- Spec caps: 8 blocks, 64 KB, 2,000 rows, 200 inline rows, 2,000 treemap cells, 200 chart
  points.

---

## Step 7: Bookkeeping, validation, commit and delivery

Final pass: vocabulary, index, tasks, changelog, relations, frontmatter validation, doctor,
commit, and the reMarkable upload of both guides.

### Prompt Context
**User prompt (verbatim):** see Step 5.
**Assistant interpretation:** Keep the ticket coherent and deliver the artifact.

**Commit (code):** see the ticket log (two commits: guide 02 + reference 02; then
bookkeeping if any file changes afterwards).

### What I did
- Added the `ui` topic to the vocabulary.
- Recorded the reference archive's provenance in `sources/01-…` (no vendoring, nothing
  outside this repo modified).
- Updated `index.md`, `tasks.md`, `changelog.md`, and related files.
- Validated frontmatter for every document and ran `docmgr doctor`.

### Why
- A ticket that an intern cannot navigate is not a deliverable.

### What worked
- `docmgr validate frontmatter` returned `Frontmatter OK` for design-doc 02, reference 02
  and sources/01 on the first run.
- `docmgr doctor --ticket NCDU-001` returned `All checks passed`.
- `docmgr doc relate` and `docmgr changelog update` accepted the new files and notes.

### What didn't work
- The first `deep` index edit failed to apply (`Could not find edits[0]`) because the
  frontmatter `Summary:` line had already been rewritten by docmgr (unquoted, no trailing
  quotes). Re-read the file and matched the actual line. Evidence: the tool error
  `Could not find edits[0] in …/index.md. The oldText must match exactly`.
- My first cut of index.md's "Documents" list put long link text across two lines, which
  breaks inline Markdown links in most renderers. Rewrote each entry as one line of link
  plus one indented description line.

### What was tricky to build
- N/A.

### What warrants a second pair of eyes
- Whether guide 02's phases (P4.5–P9) should renumber guide 01's P5–P8, or stay as
  inserted phases. I chose insertion to avoid invalidating guide 01's text.

### What should be done in the future
- Start P4.5 with the dock port and its 12 behaviour tests.

### Code review instructions
- `docmgr doctor --ticket NCDU-001`; read `index.md` first, then guide 02, then the
  reference.

### Technical details
- Commit `c68e7fa` — "NCDU-001: layout/tiles/generative-UI guide, tile DSL reference,
  provenance" (predecessor checkpoint `684d691` for guide 01 + reference 01).
- Delivery: `remarquee upload bundle` of guide 02 + reference 02 to
  `/ai/2026/12/12/ncdu-agent`, result `OK: uploaded ncdu-agent guide 02 - layout, tiles,
  generative UI (NCDU-001).pdf -> /ai/2026/12/12/ncdu-agent` (cloud delivery; physical
  device sync not verified).

---

## Step 8: Implement P1/P2 — the fake provider, the index and the query compiler

First implementation step: the part everything else stands on. A deterministic fixture
generator, the ncdu-correct index builder, the SQL migrations, and an IR compiler that
splits a pipeline into SQL (server) and JS (actor predicates), with an `explain()` that
does not lie.

### Prompt Context
**User prompt (verbatim):** "Now implement, commit at appropriate intervals and keep a detailed diary as you work (using the diary format from the skill)."

**Assistant interpretation:** Build the app for real, committing at coherent milestones,
and record each step in this diary.

**Inferred user intent:** Working code with evidence, not more design.

**Commit (code):** see the commit that follows this step.

### What I did
- `ncdu-app/package.json` — `node --test`, CommonJS.
- `ncdu-app/lib/pure.js` — mulberry32 PRNG, Box-Muller normal, FNV-1a hash, canonical JSON.
- `ncdu-app/lib/fmt.js` — one formatter (bytes/count/pct/ms/duration/date/ago/ratio).
- `ncdu-app/lib/fake.js` — the fixture: spec in, entries out; log-normal sizes, pareto
  mtimes, hardlink pairs, a 40 GiB sparse image, an EACCES directory, a symlink loop, and
  seven named anomalies.
- `ncdu-app/lib/index.js` — hardlink ownership, bottom-up directory rollup, dup_bytes,
  partial-subtree propagation, stats.
- `ncdu-app/sql/001_index.sql`, `002_results.sql`, `003_findings.sql` — the real schema.
- `ncdu-app/lib/ir.js` — node constructors, structural id, validation with field lists.
- `ncdu-app/lib/query.js` — `plan()` (SQL until the first JS op, then ops), `run()`,
  `explain()`, `applyOps()`, field whitelists, parameter binding.
- `ncdu-app/test/index.test.js` (8 tests), `test/query.test.js` (10), `test/helpers/db.js`
  (real `node:sqlite` with the real migrations).

### Why
- The guide's rule was "the fake provider must fill the same rows the real one would", so
  the tests run the migrations and the compiler against SQLite, not a mock.
- Splitting SQL/JS in `plan()` was forced by two facts: predicates are JavaScript
  (`pure()`), and the index lives behind SQL. Pretending otherwise would produce a
  `where()` that silently fetches everything.

### What worked
- 18 tests pass on the first full run after four small fixes; the fixture produces 1,094
  files with a plausible size spread and all seven anomalies present.

### What didn't work
- `sql/003_findings.sql` failed to load: `Error: near "TEXT": syntax error`. Cause:
  `check` is an SQLite keyword, so `check TEXT NOT NULL` parses as a CHECK constraint.
  Fixed by renaming the column to `check_id`.
- `dirs` queries threw `SQL logic error`: `fs_dirs` had no `name` column but `DIR_COLS`
  selected one. Fixed by adding `name` to the table and populating it in the index.
- `files()` returned 1,095 rows against `stats.nfiles = 1,094`: the EACCES *directory* is
  also a row in `fs_entries` (by design), so `files()`/`tree()` now carry
  `kind <> 'dir'`.
- `explain()` claimed `scanned >= matched` while counting a limit-wrapped plan, so it
  undercounted. Rewrote it to count the source, the matched set and the result separately;
  a JS predicate now yields `rows: null` with `rowsUpper` and `exact: false` instead of a
  number it cannot know.

### What I learned
- The 5 s turn limit and the honesty rule both point at the same design: `explain()` has
  to distinguish *scanned*, *matched*, *exact* and *upper bound*, because a JS predicate
  makes the result count unknowable without running it.

### What was tricky to build
- Directory rollup order: files add into their directory, then directories are folded
  deepest-first, and only then is `scanned=2` propagated upward. Doing the propagation in
  the same pass as the fold gave parents the wrong state.

### What warrants a second pair of eyes
- `whereJs`: a `pure()` predicate is evaluated with `new Function` **in the actor**, over
  up to 250k rows, inside a 5 s turn. That is a deliberate trust decision (the predicate
  is app-owner code, not third-party), but it is the one place a slow predicate can eat a
  turn.
- The `under`/`like` string escaping in `applyOps` for the JS fallback.

### What should be done in the future
- Add a `scan.*` action layer (P1 remainder) and a `q.runMany` batcher (P2 remainder)
  before the UI needs them.

### Code review instructions
- `cd ncdu-app && node --test 'test/*.test.js'` → 18 pass.
- Read `lib/index.js` with the four rules at the top of the file next to the tests that
  assert them; read `lib/query.js` `plan()` bottom-up (it returns the *inner* plan first).

### Technical details
- Fixture: seed 42 → 1,094 files; the EACCES dir is `/home/manuel/code/private`; sparse
  file `/home/manuel/Downloads/disk-000.img` (40 GiB apparent, 512 MiB allocated).
- `explain()` returns `{rows, rowsUpper, exact, matched, scanned, bytes, filteredInJs,
  jsOps, plan[], sql}`.

---

## Step 9: Implement P3/P4 — the fluent API, proxies and the doc protocol

The API is the product, so it got its own commit. Immutable components over the IR,
`pure()`-branded lambdas, declared parameters whose resolved values travel with the IR,
`doc()` in its three forms, and proxies that speak in usage lines.

### Prompt Context
**User prompt (verbatim):** see Step 8.
**Assistant interpretation:** Implement the query API surface exactly as
`reference/01` describes it.

**Inferred user intent:** An API the agent can use without reading source, and one that
fails loudly and usefully when misused.

**Commit (code):** the commit that follows this step.

### What I did
- `lib/ir.js` — `pure()` branding, node constructors, structural `id()`, `validate()`
  with per-kind field lists.
- `lib/guard.js` — the Proxy: `UnknownMember` with edit-distance suggestion,
  `Immutable` on set/delete, `want()` for typed arguments with usage lines, never thenable.
- `lib/docs.js` — derived `DocNode` (summary from IR, completions, params), `merge` for
  authored docs, `toMarkdown()` / `toPrompt()`.
- `lib/components.js` — `makeRuntime(env)`; every verb from the reference: `at/under`,
  `where/bigger/smaller/older/newer/ext/kind`, `groupBy/orderBy/top/limit`,
  `map/select`, `param/bind/params`, `doc/help`, `run/first/explain/toIR/id`,
  `cache/fresh`, `plan`, `fragment`; `fragments.define/use/install/doc` with a reserved
  verb list.
- `test/components.test.js` — 14 tests (now 32 total across the suite).

### Why
- `withCfg()` (attaching resolved params to `whereJs` nodes) is what makes a slider
  honest: the cache key changes, and the actor evaluates the predicate with the same
  config the author saw.

### What worked
- 32/32 tests pass, including "the parameter value reaches the predicate in the executor".

### What didn't work
- `proxy.lastCost = …` inside `run()` tripped my own `Immutable` trap. Fixed by keeping
  the cost in a closure and exposing it as a non-enumerable getter (added to the guarded
  member list so it does not become an `UnknownMember`).
- `whereJs` op did not carry `cfg` from `plan()`, so every predicate saw `undefined`
  params and filtered everything out (`0 > 0`). Fixed in `query.plan()`.
- `fragments.define` accepted a method that shadows `where`; the conflict was only caught
  at component construction. Added a `RESERVED` list so `define()` fails first.
- Derived doc summaries read `.where("size gt 100000000")`; added verb-specific
  descriptions (`.bigger(...)`, `.ext("mp4")`, `.kind(...)`, `.under(...)`).

### What I learned
- A proxy that wraps every returned function must not wrap the receiver incorrectly:
  `guard` applies with the proxy as `this`, which is what makes `this.bigger()` inside a
  fragment method work.

### What was tricky to build
- Fragment methods must be visible to the guard's `methods` list *and* be added after the
  base object is built; they are bound to the proxy, not the raw object, or `this` loses
  the traps.

### What warrants a second pair of eyes
- `map()` and `select()` run **client-side** after `run()`; they are the only place a
  transform touches rows outside the actor. Confirm that is acceptable for P6 (the agent's
  `eval` returns bounded results anyway).

### What should be done in the future
- `globs()` needs a SQL-compilable form; today it is a `whereJs` over all files.

### Code review instructions
- `node --test test/components.test.js`; read `make()` top to bottom — the proxy is built
  after every method is defined, which is the ordering that matters.

### Technical details
- `explain()` returns `{rows, rowsUpper, exact, matched, scanned, bytes, filteredInJs,
  jsOps, plan[], sql}`; a JS predicate sets `exact: false`.

---

## Step 10: Implement P4.5/P5 (part) — the dock grammar and the tile spec validator

Two data structures decide the whole UI: the layout tree and the tile spec. Both are now
implemented and tested without a browser, which is the point — the browser layer above
them only paints.

### Prompt Context
**User prompt (verbatim):** see Step 8.
**Assistant interpreter / intent:** (see Step 8) Implement the layout and the DSL.

**Commit (code):** the commit that follows this step.

### What I did
- `lib/dock.js` — `tile`/`split`, `normalize` (dedupe, active fix, empty-tile drop,
  single-child collapse, same-direction merge, size renormalization), `moveView`,
  `splitWith`, `closeView`, `activate`, `addView`, `setSizes`, `restore`.
- `lib/spec.js` — the block registry (16 kinds), `bindKind()`, `parseSelector()`, the
  full validation table from reference/02 §7, defaults, and a generated `doc()`.
- `test/dock.test.js` (11 tests), `test/spec.test.js` (11 tests).

### Why
- The dock is a proven design, but its `normalize` assumed a static view list. With
  dynamic `tile:<id>` refs, "unknown" is usually "not loaded yet", so normalize keeps the
  ref in place and reports it as `parked` instead of silently deleting a person's panel.
- Validation is the contract with the model: every code has a `fix` sentence, so an eval
  that produces a bad spec learns the correction in one round trip.

### What worked
- 54/54 tests pass across the suite.

### What didn't work
- My first dock tests passed the `{root, parked}` wrapper where a tree was expected
  (`Cannot read properties of undefined (reading 't')`) — a reminder that `normalize`
  returns a *record*, not a tree.
- Three tests encoded the wrong expectation: a parked ref keeps its tab (so the tile is
  not empty and the split does not collapse); `splitWith` flattens into the parent row
  (so `findNode(t1)` still finds the *copy* of the target tile); `tile:b` was in the
  KNOWN list, so nothing was parked. Fixed the tests, not the code.
- `nearest()` refused to suggest `bar` for `barchart` (5 edits away). Added a prefix
  fallback, which is what a person actually means.

### What I learned
- A six-line edit-distance suggestion is not enough for block kinds; prefix containment
  covers the real mistakes (`barchart`, `tablechart`).

### What was tricky to build
- `normalize` must be idempotent and total: it is called after every drag, every resize,
  every close, and by the loader. Any throw there loses a layout.

### What warrants a second pair of eyes
- `splitWith` flattening a same-direction split changes gutter proportions of the original
  tree (the new split gets 0.5/0.5 of the target's share). It matches the reference, but
  it is surprising the first time.

### What should be done in the future
- A `dock.fuzz()` test: random sequences of operations must always end in a normalized
  tree with every view exactly once.

### Code review instructions
- `node --test test/dock.test.js test/spec.test.js`; compare `lib/spec.js` codes against
  `reference/02-tile-ui-dsl-reference.md` §7 one by one.

### Technical details
- Layout doc shape: `{ v: 1, root, parked: [viewRef], at }`.
- Spec caps: 8 blocks, 12 columns, 2,000 table rows, 200 inline rows, 4 KB prose.

---

## Step 11: Implement P5.5–P7 — the actor, the tile renderer, the eval sandbox, inline cards

The integration step: everything above the index. It also became the step where three
design claims met a real slop server and lost.

### Prompt Context
**User prompt (verbatim):** see Step 8.
**Assistant interpretation:** Make the app actually run: actor actions, UI, agent eval,
generated tiles, inline cards.

**Commit (code):** `f1f99b1` — "ncdu-app: the actor, the UI and a live deployment".

### What I did
- `actor.js` — `use('sql'|'db'|'alarm')`; `setup()` seeds generation 1 from the fixture
  (1,094 files, 117 GB) inside the activation transaction; `scan.start` marks a running
  generation and schedules `alarm.at(now+1,'scan.step')`; `scanStep` writes and completes it;
  `q.run`/`q.explain`/`q.runMany` (batched, per-bind errors, 3.5 s budget);
  `file.read` (synthesised bytes with real magic headers) and `file.verify` (magic,
  truncated, empty → verdict + findings rows); `tile.create/update/list/get/delete`
  (server-side spec validation, idempotent by owner+title); `plan.create/plan.apply`
  (expect-drift check); `q.save`/`q.list`.
- `ui/` — `h.js` (25-line hyperscript), `bridge.js` (claude.use once, `call()`, the
  components env, tiles/layout/views loading), `tile.js` (bind collection → one
  `q.runMany` → 16 block renderers), `treemap.js` (squarified, hand-rolled),
  `views.js` (Navigator, Files with a slider, Inspector, Checks, Queries, Docs),
  `agent.js` (chat, streaming markdown, inline card hydration, `/eval` box),
  `eval-worker.js` (Web Worker: no DOM, no claude, an RPC bridge to the page, `vars()`),
  `layout.js` (dock painting, tab drag, gutter resize), `main.js` (registry, `ncdu:`
  dispatch, header), `styles.css`.

### Why
- The 5 s turn limit made the scan an alarm-driven step even for the fake provider: the
  same shape the real provider will need.
- `q.runMany` exists because a six-block tile must be one round trip, not six turns.
- The eval sandbox is a Worker so the agent's code cannot touch the page's closures; it
  reaches data only through RPC to `q.run`.

### What worked (evidence)
- `slop app status ncdudata` → `broken: ""`; `slop app logs` → "seeded generation 1 1094
  files 117023115065.6 bytes".
- `slop call ncdu1 q.run …` twice → second answer `cached: True`.
- `slop call ncdu1 file.verify '{"paths":[…clip-000.mp4…]}'` → `verdict: broken`,
  `truncated: container ends early`, 192 bytes read.
- `slop call ncdu1 tile.create` twice with the same title → `updated: true`, same id.
- In the browser (guest): `window.claude` in the sandbox frame, eval box returned 17 rows
  for `files().bigger("1GB")` in 265 ms; `ui.tile(...)` docked a "▤ Verdicts" tab with
  stats (17 / 92.4 GB) and bars (iso 41.1, img 40.0, mp4 12.2 GB); a re-render after
  reload kept the tab (layout from localStorage).

### What didn't work
- `ui/layout/<id>`: `invalid_argument: … has 3 segments: a document path has an even
  number`. Then `ui/layouts/{self}/main`: `{self} must be the last segment`. Fix:
  `layout/{self}` (2 segments, `{self}` last). Guide 02 §14.1.
- Guest layout write: `this viewer cannot write "layout/vis_…"`. `{self}` is for signed-in
  people. Fix: keep the document for members, fall back to `localStorage` for guests, one
  toast. §14.2.
- `slop.visitor()` returned `{}`; the id comes from `user.me()`. §14.3.
- `saveLayout(root, parked)` shadowed the module's `window` alias, so
  `root.localStorage.setItem` threw and the fallback silently did nothing. Renamed the
  parameter. (A shadowing bug caused by naming a layout tree `root` — worth remembering.)
- Cache hits returned no `explain`, so `r.explain.matched` threw
  `Cannot read properties of null (reading 'matched')` on the second view of Navigator.
  The actor now recomputes `explain` on a hit. §14.4.
- The `stats` block was handed its first item's bind instead of the whole bind map, so
  every stat rendered `0 B`. §14.4 (plus: `count()` must not default to `bytes`).
- A patch value of `2.4 * 1024**3` produced a float size (2576980377.6). Sizes are
  integers now (`Math.round` on patched sizes).

### What I learned
- slop's document-path rules are two constraints, not one, and they meet exactly at
  `<collection>/{self}`. That is the single most reusable fact of this step.
- The 16 k tool-result cap is generous compared with what a UI wants: the eval box already
  truncates at 9 k, and `top(n)` is what keeps answers readable.

### What was tricky to build
- The eval worker needs the components runtime, which needs `env.exec`, which needs
  `claude` — which only exists on the page. The RPC (`{type:'call'}` / `{type:'reply'}`)
  is the seam, exactly as `apps/bench/sandbox.js` does it.

### What warrants a second pair of eyes
- `plan.apply` writes `mutations` rows but does not delete or move any bytes (the fake
  provider has no bytes to move). The audit trail and the drift check are real; the
  effect is not. This must not be mistaken for a working trash.
- The eval worker has no CPU/memory limit of its own; a runaway `while(true)` blocks the
  worker (the page recovers by timing out at 60 s and dropping the promise, but the worker
  stays busy).

### What should be done in the future
- Replace the hand-rolled squarify with the reference's simpler "slice and dice" fallback
  when cells get tiny; today deep rows show as 1–2 px slivers.
- Add the fuzz test for `dock` operations (still open from Step 10).

### Code review instructions
- `cd ncdu-app && node --test 'test/*.test.js'` (64 pass).
- Then read `actor.js` actions in order (scan → q.run → q.runMany → verify → tile.* →
  plan.*); each returns the shape `ui/tile.js` expects.
- In the browser: open the mount, `/eval return await files().bigger("1GB").run()`.

### Technical details
- Mount used for verification: `https://apps.slop.yolo.scapegoat.dev/ncdu` (store
  `ncdu1` running `ncdudata`), guest granted `view` + `interact`.
- Screenshot kept at `ncdu-app/docs/screenshots/01-workbench.png`.

---

## Step 12: Final verification pass — the UI walks, the verdicts make sense

After the browser worked, I did a pass over the things a person actually does: click a
row, verify a file, read a generated tile. Two more bugs fell out, and one of them was a
correctness problem rather than a crash.

### Prompt Context
**User prompt (verbatim):** see Step 8.
**Assistant interpretation:** Do not stop at "it renders": exercise the paths the guide
promises and fix what they expose.

**Commit (code):** see the commit that follows this step.

### What I did
- Fixed `host` in `ui/main.js`: it exposed `path`/`selection` as **copies** taken at boot,
  so every view saw `undefined` after a selection. They are getters over `N.ui.state` now.
- Tightened the `magic` check in `actor.js`: a *non-container* file with no magic is
  normal, not broken. Only an extension that promises a container (`png jpg jpeg gif mp4
  mkv mov webm zip gz pdf sqlite iso`) has to identify itself, and a detected magic that
  contradicts the extension is always a finding.
- Re-verified in the browser and with `slop call`, and captured two screenshots.

### Why
- "This 40 GB file is broken" was being said about a sparse disk image, which would make
  the agent's most useful sentence untrustworthy.

### What worked (evidence)
- `slop call ncdu1 file.verify` on the declared anomalies:
  `mod-000.js -> broken | magic: extension says .js, bytes say zip`,
  `archive-000.zip -> broken | truncated: container ends early`,
  `dump-000.gz -> broken | truncated: bad trailer`,
  `paper-000.pdf -> broken | truncated: no %%EOF`,
  `image-000.iso -> suspicious | magic: expected a iso header, found none; empty: zero bytes`,
  `disk-000.img -> ok | clean`,
  `clip-000.mp4 -> broken | truncated: container ends early`.
- In the browser: clicking `clip-000.mp4` in Files opens Inspector with its first bytes,
  and `verify` answers `verdict: broken — magic ok (64 B), truncated container ends
  early (128 B), empty ok`.
- `node --test 'test/*.test.js'` → 64 pass, 0 fail.
- Screenshots: `ncdu-app/docs/screenshots/01-workbench.png`,
  `02-inspector-verdict.png`.

### What didn't work
- The first browser pass "verified" `/home/manuel/Downloads/disk-000.img` as broken (the
  bug above), and the first Inspector attempt showed "Nothing selected" because my
  Playwright click ran while the Inspector tab was active and `.files-table` was not in
  the DOM. The test had to activate the Files tab first — a reminder that the dock only
  renders the *active* view.

### What I learned
- Verdict semantics are a product decision, not a detail: `broken` must mean "this is
  wrong", not "I could not classify it". `unknown` exists for that.

### What was tricky to build
- Nothing structural. The two bugs were a state copy and a predicate that conflated
  "absent" with "bad".

### What warrants a second pair of eyes
- `verify` currently reads 192 bytes per file from the fake provider. The cost numbers in
  `bytesRead` are honest for the fake and must be re-derived for a real provider.
- `file.verify` accepts up to 500 paths per call and writes a findings row per check;
  check the write volume before pointing it at a 100k-file selection.

### What should be done in the future
- Add the duplicate two-pass (size → hash) with the same cost discipline.
- Make `plan.apply` move bytes once a writable provider exists.

### Code review instructions
- `cd ncdu-app && node --test 'test/*.test.js'`; then in a browser: Files → click a row →
  verify; `Verify anomalies` in Checks; `/eval return await files().bigger("1GB").top(3).run()`.

### Technical details
- Container extensions that must identify themselves: png, jpg, jpeg, gif, mp4, mkv, mov,
  webm, zip, gz, pdf, sqlite, iso.

---

## Step 13: Delete the remote test deployment, run local, and let the real agent loose

The request was to remove the test stores ("we only want local") and to answer whether
slop-computer itself needs to change. Both needed work: a cleanup, a local deployment, and
the first run of the **real** agent (the local server has `--llm pi`), which found two API
gaps nobody could have seen from the design.

### Prompt Context
**User prompt (verbatim):** "remove the test stores, we only want local. Does this need slop computer modifications?"

**Assistant interpretation:** Delete the remote stores and mount; make the local deployment
the one that counts; then answer the platform question with evidence from the built app.

**Inferred user intent:** No stray state on a shared server, and a straight answer about
whether slop has to change.

**Commit (code):** see the commit that follows this step.

### What I did
- `slop mount rm apps.slop.yolo.scapegoat.dev /ncdu` → `removed`.
- `slop store rm ncdu1` → `deleted: ncdu1`; `slop store rm ncdudata` → `deleted: ncdudata`.
  Verified: no `ncdu` stores and no `/ncdu` mounts remain on that server.
- Found the local server was already running: `slop serve --local --llm pi --data
  /home/manuel/.local/share/slop-local --listen 127.0.0.1:18300 --admin-email
  jig@example.test`. Logged in as that admin with an **isolated** credentials file
  (`ncdu-app/data/creds.yaml`, gitignored) so the normal login is untouched.
- Local deploy: store `ncdu`, push, instance `ncdu1`, mount
  `apps.localhost:18300/ncdu`, `@guest view` + `@guest interact`,
  `slop policy set ncdu sample @member on`, `slop llm set jig@example.test on --budget 500000`.
- Wrote `ncdu-app/scripts/local-up.sh` so this is one command next time.
- Ran the real agent in the browser and fixed what it exposed (below).

### Why
- The local server is the one with a model backend, so it is the only place the agent
  path can be tested at all.

### What worked (evidence)
- `slop app status ncdu` → `broken: ""`; `slop app logs ncdu` → `seeded generation 1
  1094 files 117023115066 bytes`; `slop call ncdu1 scan.status` → `state: complete`.
- Guest browser: the app renders (Navigator treemap, Files table, slider, cache hit).
- Signed in as `jig@example.test`: `agentAvailable: true`, and the agent ran a real
  investigation — top-5 by size, an integrity filter, then a careful answer that named both
  queries and explained the sparse file correctly. A second run created a tile
  (`▤ Top 5 files — size & integrity verdict`) through `ui.tile`.
- 64 node tests still pass.

### What didn't work (and what I changed)
- The agent wrote `explain(q)` and got `explain is not defined`; it also had no way to
  verify a file, so "broken" was unanswerable from the sandbox. Added to the eval scope:
  `explain(q)`, `run(q)`, `verify(paths, checks)`, `read(path, {range})`, and an `fx`
  namespace (`stat`, `read`, `verify`, `dir`, `list`, `findings`); rewrote the system
  prompt around "components are lazy — call `.run()`" and the verify call.
- The agent passed **components** where a spec wants an IR (`bind: { q: files().top(5) }`),
  which is the natural thing to write and failed validation. `ui.tile`/`ui.report` now
  convert components to IRs inside the sandbox (`normalizeSpec`), and `spec.js` says
  "bind.q is a string, not a query — pass the component or its IR" when it is a string.
- Error text was truncated by long component descriptions
  (`files().orderBy("size","desc").orderBy("size","de…`), hiding the actual mistake; the
  guard now caps the component name at 60 chars in messages.
- `slop.visitor()` is `{}`; `user.me()` works (already known, re-confirmed here).
- First agent ran 12+ evals in a loop and hit `quota_exceeded` at a 200k budget. Two
  causes: the missing bind conversion (fixed) and a prompt that did not say "read
  `ui.specDoc()` before writing a spec" (added). Budget raised to 500k for testing; the
  loop is the behaviour this app exists to bound, so the prompt matters more than the budget.

### What I learned
- An agent's first-contact failures are UX data: every one of them was a missing
  affordance (`verify`, `fx`, component→IR), not a model mistake.
- The local server with `--llm pi` is the real integration test; the fake backend could
  never have shown me the bind-shape problem, because no one was writing specs.

### What was tricky to build
- `normalizeSpec` must run **before** the spec is serialized to the actor, because a
  component holds functions (`pure()` sources) and the spec must be plain JSON.

### What warrants a second pair of eyes
- `fx.list` is `files().under(p).limit(200)`; a 200-row cap is arbitrary and the model is
  not told the truncation happened. `run()` reports `total`; `fx.list` should too.
- The agent-created tile's stat read `unknown 561.8 GB` — the model chose a field name the
  selector parser did not recognise. `applySelector` returns `null` for an unparsable
  selector and the renderer prints it as a value; it should refuse the block at validation
  time instead (the validator only checks stats' `field`, not `stat`'s).

### What should be done in the future
- Validate `stat.field` with the same selector parser the stats items use (one-line fix in
  `spec.js`, but it deserves a test).
- Publish the answers to `reference/03-slop-change-requests.md` as the slop tickets, if
  the real-disk provider is picked up.

### Code review instructions
- `cd ncdu-app && node --test 'test/*.test.js'`.
- `bash ncdu-app/scripts/local-up.sh` then open `http://apps.localhost:18300/ncdu`,
  sign in with `jig@example.test`, ask "what are the five biggest files and are any of
  them broken?".
- For the platform answer: `ttmp/.../reference/03-slop-change-requests.md`.

### Technical details
- Local: `http://slop.localhost:18300`, live host `apps.localhost:18300`, data
  `~/.local/share/slop-local`, isolated creds `ncdu-app/data/creds.yaml`.
- Remote cleanup: stores `ncdu1`, `ncdudata` deleted; mount `/ncdu` on
  `apps.slop.yolo.scapegoat.dev` removed.

---

## Step 14: Rebase slop-computer onto PR #68 (Slop Desktop) and re-answer the platform question

The user merged a desktop branch and asked me to rebase onto it and look. The point of
looking was to find out whether Slop Desktop changes the "does this need a `hostfs`
module?" answer.

### Prompt Context
**User prompt (verbatim):** "can  you rebase slop-computer and see the desktop computer stuff i just merged https://github.com/go-go-golems/slop-computer/pull/68"

**Assistant interpretation:** Bring `~/code/wesen/slop-computer` up to date (read-only for
me — this ticket is the only repo I change), read SLOP-014/SLOP-015, and report whether it
alters the hostfs verdict.

**Inferred user intent:** Check whether the new desktop capability already gives apps access
to the host's filesystem, which would remove the one platform change I asked for.

**Commit (code):** see the commit that follows this step (ticket docs only; nothing in
slop-computer was modified or committed).

### What I did
- `git stash push` of the one modified file (`ttmp/vocabulary.yaml`), `git pull --ff-only`
  from `d594659a` to **`2c208c71`** (the PR #68 merge, plus four review-fix commits), then
  `git stash pop`. The pop conflicted (upstream added a `desktop` topic, the stash added
  `review`); resolved as a **union** and verified with PyYAML that every category has no
  duplicate slugs. Marked resolved and dropped the stash; nothing committed.
- Read: `pkg/doc/topics/32-capability-desktop.md` (490 new lines), `62-desktop-app.md`
  (187), `pkg/apptypes/page.d.ts` (+162), `web/runtime/src/desktop.ts` (215),
  `web/desktop-api` (engine, simulator, kit), `pkg/actor/modules.go` (+48),
  `desktop/src/main/desktop/{files,electron}.ts`, `pkg/desktopapi/plan_test.go` + its
  golden IR, and the PR body.
- Recorded the analysis as `reference/03` §6.

### Why
- The answer "one Go module is required" is only true if nothing else on the platform can
  read the disk. A new desktop capability is exactly the kind of thing that could make it
  false, so I checked the implementation rather than the PR description.

### What worked
- The rebase is clean and the branch is `2c208c71`; the working tree is back to the state I
  found it in (one modified vocabulary file, two untracked items).

### What didn't work
- `git stash pop` conflicted on `ttmp/vocabulary.yaml` (both sides added a topic). A union
  resolution was right here because the file is an additive list; `git stash` kept the entry
  until I dropped it, so nothing was at risk.

### What I learned
- **Slop Desktop does not read a directory.** The picker is
  `showOpenDialog({properties: ['openFile']})`, so no `openDirectory`, no `readdir`, no
  `stat` of an arbitrary path. Files become readable one at a time, by consent (pick, drop,
  open-with), as `{name, size, type, read()}`. A scan cannot be built on that.
- It is, however, a **whole new surface** for this app: a tray whose label is the index
  total (`use('desktop').state('total')` from the actor), menu items that call
  `file.verify`, a global shortcut, drop-a-file-to-verify. That needs **no platform change**
  — one `desktop.js` and a `capabilities.desktop` block.
- `web/desktop-api` is the same design as our tile DSL, one level more mature: kinds +
  params + fragments + proxy diagnostics + **a golden IR** + **a simulator**. Two things to
  copy before `spec.js` hardens.
- `pkg/client/dial.go` (loopback dialing of `*.localhost`) is what makes our local-only path
  dependable on macOS.

### What was tricky to build
- Nothing built. The tricky part was reading carefully enough not to hand back a
  "no change needed" that would be wrong: the capability *looks* like file access until you
  see `openFile`-only in the adapter.

### What warrants a second pair of eyes
- Whether a **directory drop** (`d.drop` with `accept({types})`) can deliver a folder
  recursively. `files.ts` maps a path to `{name, size, type}` with `statSync`, and the
  picker refuses directories, so my reading is "no" — but a drop of a folder is worth one
  experiment before anyone concludes it is impossible.
- If drive-by scanning without `hostfs` matters, the smallest platform ask is **an
  `openDirectory` picker plus `readdir` on a picked directory** — consent once per tree,
  not per file. That is a much smaller change than the module and might be the better one.

### What should be done in the future
- A `desktop.js` for ncdu-agent (tray total, open workbench, verify a dropped file), once
  the local binary is rebuilt with PR #68.
- Port the golden-IR and simulator ideas to `spec.js` tests.

### Code review instructions
- `cd ~/code/wesen/slop-computer && git log --oneline -1` → `2c208c71`.
- `pkg/doc/topics/32-capability-desktop.md` §"A picked file" and
  `desktop/src/main/desktop/electron.ts:112-131` are the two places that settle the
  hostfs question.
- Ticket: `reference/03-slop-change-requests.md` §6.

### Technical details
- PR #68 files of interest: `pkg/client/dial.go`, `cmd/slop/cmds/auth_desktop.go`,
  `desktop/src/main/desktop/{host,scene,bridge,installations,files}.ts`,
  `web/desktop-api/{src,test}`, `pkg/desktopapi/{desktopapi.go,plan_test.go,testdata}`,
  `pkg/actor/modules.go`, `web/runtime/src/desktop.ts`, `pkg/doc/topics/{32,62}-*.md`.
- The installed `slop` binary predates the merge (2026-12-07), so `slop help` has no
  `capability-desktop` until a `make build`.

---

## Step 15: Answer "would expanding hostfs work?", write the handoff, publish the vault report

Three deliverables in one pass: the technical answer to the hostfs question (as a
specification the next engineer can implement), a handoff document, and a deep-dive report
for the vault, which is pushed to `go-go-parc`.

### Prompt Context
**User prompt (verbatim):** "would expanding hostfs work? Maybe write up your findings so far and we'll hand things off to our colleague to continue. w write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill).      
 Commit and push the bsidian vault when done (go-go-parc vault).   

Also I hope you wrote diary and committed at appropriate intervals?"

**Assistant interpretation:** Answer the module question with a design, produce a handoff for
a colleague, publish a long-form report into the vault and push it, and account for the
diary and commit cadence.

**Inferred user intent:** Clean transfer of ownership, with the platform decision settled
well enough that the next person can implement without re-deriving it.

**Commit (code):** see the commit that follows this step; vault commit `c848b4d`.

### What I did
- **`design-doc/03-hostfs-module-design-and-expansion-analysis.md`.** Verified the grant
  path in the source (`catalogModule`: `use()` is null without a *current* grant; config
  decoded with `DisallowUnknownFields` + `exactKeys` + `Validate()`; `a.io` for real I/O),
  found that **no module currently uses `ClassScoped`**, and specified a `walk(root, {cursor,
  maxEntries, sniff})` batch API instead of a Node-`fs` mirror, with the boundary argument in
  numbers. Includes confinement (`EvalSymlinks` then containment), three gates (server switch,
  per-app grant, module null), a nine-test list, and what the change cannot fix.
- **`playbooks/01-handoff.md`.** What runs with evidence, the one-command local setup,
  file inventory, four facts that save an hour, the deliberately-unfinished table, five open
  decisions with defaults, eight traps that already cost time, and the document order.
- **Vault report** `Projects/2026/12/12/PROJECT REPORT - NCDU-001 - Disk usage assessment on
  slop - A Technical Deep Dive.md` in `go-go-parc`: textbook-style prose (no analogies),
  mermaid diagrams for the architecture, the IR/SQL/JS split and the walk-batch sequence,
  real traces (the PureRequired error, the allowlist message, the three first-contact evals),
  and the five corrected claims.

### Why
- "Would it work?" is answered twice: the mechanics exist (source-checked), and the *shape*
  of the module decides whether a scan is 200 turns or a million promises. Answering only the
  first would have produced a module that works and cannot scan.

### What worked
- Tests: `node --test 'test/*.test.js'` → 65 pass.
- Vault: `git push` → `40d49d1..c848b4d  main -> main`.
- `docmgr validate frontmatter` OK for both new documents; `docmgr doctor` clean.

### What didn't work
- Nothing failed in this step. The only correction was to move the hostfs answer out of
  `reference/03` and into its own design doc once it grew past a section: a specification
  with nine tests is not a paragraph.

### What I learned
- The walk-batch API is the whole design. An `fs`-shaped module (`stat`/`readdir` per entry)
  would satisfy every requirement on paper and run at IPC speed, which is the failure mode
  that reads as "the disk is slow" and is not.

### What was tricky to build
- Nothing built. Writing the vault report required re-reading the ticket rather than the
  memory of the build: three numbers in the first draft (line counts, test counts) were stale
  and had to be regenerated from the files.

### What warrants a second pair of eyes
- The claim that no module uses `ClassScoped` is a `grep` over the current tree
  (`grep -rn "ClassScoped"` → the constant only). If a bridged module registers with it
  through a helper, the grant path is less novel than design-doc 03 says.
- The cost estimates in design-doc 03 §6 are estimates; the first implementation should
  replace them with measurements.

### What should be done in the future
- Implement `hostfs` from design-doc 03, then point `lib/index.js` at a real directory in a
  test and reuse the existing contract assertions.
- Add the golden-IR and simulator patterns from `web/desktop-api` to the tile spec tests.

### Code review instructions
- `design-doc/03` §2 and §4 have the source citations that decide the shape; §8 is the test
  list to implement first.
- `playbooks/01-handoff.md` §2 is the runbook; if it does not work on a clean machine, it is
  wrong.
- Vault: `Projects/2026/12/12/PROJECT REPORT - NCDU-001 - …`, commit `c848b4d`.

### Technical details
- Module class mechanics: `pkg/actor/catalog.go:27-33` (classes), `:56-73` (`Module`),
  `:90-140` (`DecodeConfig`), `pkg/actor/modules.go` (`catalogModule`), `pkg/actor/actor.go:924`
  (`io`).
- Commit cadence for this ticket: `git -C /home/manuel/code/wesen/2026-12-13--ncdu-agent log
  --oneline` shows every checkpoint from `d694c15` (index/query) through this step; the diary
  has a numbered step per checkpoint.
