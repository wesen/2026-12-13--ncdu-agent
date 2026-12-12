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
