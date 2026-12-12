---
Title: 'Intern guide: ncdu-agent, a disk-usage assessment app on slop with a fluent JS API and a single eval() agent tool'
Ticket: NCDU-001
Status: active
Topics:
    - slop
    - disk-usage
    - js-api
    - agent
    - filesystem
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Design and implementation guide for a slop-hosted disk-assessment UI: a cached, ncdu-style size index behind a fluent, documentation-carrying JS API, driven by an LLM agent whose only tool is eval(). Includes the answer to 'does slop-computer need a change?' (v1: no; later: one narrow module)."
LastUpdated: 2026-12-12T15:40:00-05:00
WhatFor: "Onboarding an intern onto the ncdu-agent build: system map, slop mechanics, data model, JS API grammar, eval sandbox, agent wiring, phases and tests."
WhenToUse: "Read before writing any code in this repo; use as the reference during implementation and review."
---

# Intern guide: ncdu-agent

A web UI that answers *"why is my disk full, and what on it is real?"* — built on
**slop** (a store-and-app server), driven by an LLM agent whose single tool is
`eval()`, and built on top of a JavaScript API that is itself the product: a fluent,
introspectable, self-documenting query language over a cached filesystem index.

This document is written for an intern who has never seen slop. It assumes you know
JavaScript, Go, SQL, and how a web page talks to a server. By the end you should know
what every component is, why it exists, where its code lives, what its contract is,
and in which order to build it.

> **Read this the same way you would read a map before a hike.** Sections 1–3 are the
> terrain (what slop is, what runs where, what authority each part has). Section 4 is
> the data. Section 5 is the design of the JS API — the part with the most opinions.
> Section 6 is a ladder of examples from one line to a full investigation. Section 7
> is the agent. Section 8 is what you actually type, in order.

---

## 1. Executive summary

We want three things that normally live in three different programs:

1. **A cached size index** of a filesystem, like `ncdu`: per-directory totals, per-file
   sizes, both `apparent` and `allocated`, hardlinks counted once, sparse files
   visible, unreadable directories recorded rather than silently dropped.
2. **A JavaScript API** you can drive by hand, from a UI control, or from an LLM: a
   fluent builder over a small grammar of composable components, where every component
   carries its own documentation, exposes typed parameters (sliders), can be extended
   by "fragments", and reports use errors precisely via proxies.
3. **An agent** with exactly one tool — `eval(code)` — that writes JavaScript against
   that API to answer questions like *"what are the 200 biggest files that are
   certainly corrupt?"* or *"is this `node_modules` real or a symlink farm?"*

The host is **slop**. slop gives us stores (documents, files, SQL tables), a page
runtime (`window.claude`), a server-side actor running JavaScript on goja, an agent
session capability with page-side tools, and a CLI. It does **not** give us the host's
disk — see §2 for the evidence, and §3.2 for why that is a design *decision* rather
than an obstacle for v1.

### 1.1 The decision that shapes v1

> **v1 uses a fake disk provider.** A deterministic fixture — generated from a seed at
> app activation — fills the exact same SQL index a real scanner would. Every layer
> above the provider (index, API, docs, eval harness, agent, UI) is built and tested
> against it. The real-disk provider is a **drop-in replacement of one module**, later.

This is not a compromise. It is the standard ports-and-adapters arrangement, and it
happens to be the only arrangement slop permits today (no host filesystem exists for
actors — §2.4). It also gives us:

- **Determinism**: the fixture is a pure function of a seed, so tests are exact.
- **Adversarial data on demand**: truncated PNGs, zero-byte lock files, wrong-extension
  blobs, hardlink clusters, sparse 40 GiB files, permission-denied dirs, symlink loops
  — all generated, none of them requiring a real disk to be in that state.
- **Speed**: a "70 million file" disk in milliseconds, so the UI and agent can be
  iterated without waiting for a walk.
- **A contract**: because the fake provider writes the same rows as the real one, the
  index schema is specified by something that already runs.

The real provider is designed for now (§3.2, §9.2) but not built in v1.

### 1.2 Component map

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  BROWSER (sandbox origin  s<label>.<sandbox host>/v/<n>/)                     │
│                                                                              │
│  ┌────────────────┐   ┌──────────────────────┐   ┌────────────────────────┐  │
│  │  Left pane     │   │  Right pane           │   │  Inspector             │  │
│  │  ncdu-style    │   │  agent chat           │   │  facts + verdict       │  │
│  │  treemap/table │◄──┤  (claude.use agent)   ├──►│  + doc() panel         │  │
│  └───────┬────────┘   └──────────┬────────────┘   └────────────┬───────────┘  │
│          │  same JS API          │ tool: eval(code)             │              │
│          ▼                       ▼                              │              │
│  ┌──────────────────────────────────────────────────────────────┴───────────┐ │
│  │  API RUNTIME  (page)                                                     │ │
│  │   components → IR/DAG → cacheKey → memo ─┐    mutations (direct)         │ │
│  │   doc() / fragments / proxy guards       │                               │ │
│  └──────────────────────────────────────────┼───────────────────────────────┘ │
└─────────────────────────────────────────────┼────────────────────────────────┘
                                              │ claude.use('slop').call(action)
                                              ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  ACTOR  (server, goja, one turn at a time, 5 s of JS per turn)                │
│   actions: scan.start/step/status · q.run · q.explain · file.read/hash/probe  │
│            mutate.plan/apply · doc.*                                          │
│   tables:  fs_dirs fs_entries fs_errors q_results findings paths             │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │  provider port (one function)
                     ┌──────────┴───────────┐
                     ▼                      ▼
             ┌───────────────┐      ┌────────────────┐
             │ FAKE PROVIDER │      │ HOST PROVIDER   │
             │ seed → tree   │      │ (later; see §9) │
             │ in SQL        │      │ hostfs module   │
             └───────────────┘      └────────────────┘
```

### 1.3 What "validity" means here

The user's phrase was *"read those files and run other file operations to collect data
to figure out their validity"*. Concretely, a **validity verdict** is a small, evidence
-backed record per path:

```js
{
  path: "/home/manuel/Downloads/2024-05-talk.mp4",
  verdict: "broken",            // ok | suspicious | broken | unknown
  checks: [
    { id: "magic",       ok: true,  kind: "mp4", extOk: true },
    { id: "container",   ok: false, reason: "no moov atom; mdat truncated at 78%" },
    { id: "mtime",       ok: true,  at: 1716480000 },
  ],
  bytesRead: 4096,
  costMs: 7,
  confidence: "high",
}
```

The point is not to be `ffprobe`. The point is to answer *"is this 40 GB file worth
keeping, or is it 40 GB of truncated download?"* cheaply and in bulk — every check has
a **cost**, and the API makes cost explicit (§5.9).

---

## 2. Orientation: what slop actually is

Everything in this section is verified against the slop source tree at
`/home/manuel/code/wesen/slop-computer` (commit `d594659a`) and against
`slop help <topic>` from the installed binary. Read the help pages yourself; this
section is the summary you need to *interpret* them.

### 2.1 The nouns

| Noun | Meaning, in one line |
|---|---|
| **Store** | The unit of data and access: documents (JSON at paths), files (versioned tree), SQL tables, a commit log, alarms. |
| **App** | A store whose tree contains `app.json`: `index.html` (page, runs in a browser), `actor.js` (server side), `verbs/*.js` (CLI), `sql/*.sql` (migrations), `vendor/`. |
| **Snapshot / ref** | A frozen tree (`slop push` makes one), and a movable name (`main`) pointing at one. |
| **Mount** | host + path pattern → store. `apps.localhost:18300 /ncdu → ncdudata`. |
| **Level** | Your standing on one store: `view < interact < admin < owner`. |
| **Grant** | Give a subject (person, guest, `store:<id>`, or a group) a level on a store. |
| **Capability** | A named API a page declares in `app.json` and asks for with `claude.use(name)`: `db`, `user`, `agent`, `sample`, `files`, `downloads`, … |
| **Policy** | Which *audiences* may use a capability in one app (`slop policy set <app> sample @member on`). |
| **Actor** | The live server-side instance of one store running its `actor.js`, handling **one turn (event) at a time**, each in one transaction. |
| **Verb** | One server operation (`docs.get`, `actor.call`). The same table serves CLI, HTTP and `slop eval`. |

Help pages (in the binary, and as Markdown in `pkg/doc/topics/`):

```
slop help slop-overview          pkg/doc/topics/01-slop-overview.md
slop help building-apps          pkg/doc/topics/10-building-apps.md
slop help app-manifest           pkg/doc/topics/11-app-manifest.md
slop help page-runtime           pkg/doc/topics/20-page-runtime.md
slop help capability-db          pkg/doc/topics/21-capability-db.md
slop help capability-slop        pkg/doc/topics/24-capability-slop.md
slop help capability-files       pkg/doc/topics/28-capability-files.md
slop help capability-sample      pkg/doc/topics/30-capability-sample.md
slop help capability-agent       pkg/doc/topics/31-capability-agent.md   ← read twice
slop help actors                 pkg/doc/topics/40-actors.md            ← read twice
slop help app-verbs              pkg/doc/topics/41-using-app-verbs.md
slop help llm-access             pkg/doc/topics/50-llm-access.md
slop help llm-backend-pi         pkg/doc/topics/61-llm-backend-pi.md
slop help server-configuration   pkg/doc/topics/60-server-configuration.md
```

### 2.2 Three places run code, with three different authorities

This is the single most important table in the document. Most confusion — and every
security bug — comes from forgetting it.

| Where | Code | Runs as | Can reach | Notes |
|---|---|---|---|---|
| **Page** | `index.html` + JS, in an iframe on the store's own **sandbox origin** `s<label>.<sandbox host>/v/<n>/` | the **viewer** | only `window.claude.use(name)` | Every call is checked against the viewer's level *and* the app's declaration. Opening the sandbox URL directly makes every `claude.use()` return `null`. |
| **Actor** | `actor.js` (goja, server) | the **store** for writes; `ctx.visitor` for the caller | `use(name)` modules: `db`, `sql`, `files`, `alarm`, `storage`, `room`, `sample`, `stores`, `fetch`, `secrets`, `platform`, Go modules (`fs`, `path`, `database`, `express`, `crypto`, `buffer`, `events`, `yaml`) | One turn at a time per store. Each turn commits atomically. An `await` on real I/O **ends the turn**; code after it runs in a new turn. |
| **App verb** | `verbs/*.js` via `slop on <store> …` | the **CLI user** | only `require('slop')` | Explicitly **no** `fs`, `path`, `os`, `http`, `child_process`. `require("fs")` → `Invalid module`. |
| **`slop eval`** | JS in a worker process on the **server** | the caller's delegate | `slop.*` verbs only | Memory/CPU-limited worker (`pkg/jseval/worker.go`). No filesystem. |

### 2.3 The limits (memorize these; they dictate the architecture)

| Limit | Value | Source | Consequence for us |
|---|---|---|---|
| Actor turn: JS run time | **5 s**, then interrupted | `pkg/actor/actor.go:35` (`TurnLimit`) | **A disk walk cannot happen in one turn.** It must be incremental, resumable, and driven by alarms. |
| Actor idle retirement | 60 s | `pkg/actor/actor.go:36` | Never keep scan state in module globals. Everything durable goes in SQL/documents. |
| Caller waits for an awaited result | 60 s | `pkg/actor/actor.go:37` (`CallTimeout`) | A page action call must return in ~a minute. |
| `sample` call | 180 s | `slop help actors` | Fine for the agent; irrelevant to scanning. |
| Agent tool call timeout | 600 s default, 1.8 M max | `slop help capability-agent` | `eval()` gets generous time; still bound it. |
| Agent tool result | cut at 16,000 chars | idem | Results must be **summarized by the API**, not dumped. This is why every list component has `.top(n)`. |
| `fetch` from an actor | 30 s, 10 MiB | `slop help actors` | The basis of the sidecar fallback (§9.4). |
| `slop eval` worker | 256 MiB default, 70 s CPU/job | `pkg/jseval/worker.go` | Not our runtime, but the same isolation idea we copy in the page. |

**The 5-second turn is the hinge of the whole design.** It is why the index must be
built incrementally with a committed cursor, why cached aggregates are mandatory, and
why the JS API must be able to answer `explain()` — a *cost estimate* — before running
anything.

### 2.4 The filesystem question, with evidence

We asked: can a slop app read the host's disk? Three checks, all negative:

1. **The actor's `fs` module is in-memory.** `pkg/actor/builtins.go:29-31` registers
   `fs` with the doc string *"go-go-goja's fs API over an in-memory tree the actor owns
   (**never the host's disk**); it follows the turn and empties on restart."* The
   implementation is `pkg/actor/memfs.go` (524 lines of an in-memory tree). It is class
   `own`: on by default, configurable (`maxBytes`, `maxFiles`), and deliberately
   scoped to the actor's own memory.
2. **`slop eval` has no filesystem.** `pkg/jseval/*` runs programs with `slop.*` verbs
   in scope; the worker sets `RLIMIT_DATA`/`RLIMIT_CPU` and a heap watchdog
   (`pkg/jseval/worker.go:41-55`). Nothing exposes `fs`.
3. **App verbs have no filesystem.** `slop help app-verbs`: *"No file system, process,
   network or timers: `require("fs")`, `"path"`, `"os"`, `"http"`, `"child_process"`
   fail with Invalid module."*

There is also no desktop/shell build of slop in the repository: no Tauri, Wails or
Electron dependency in `go.mod`, no `slop desktop` command, and the only "desktop"
strings are `apps/catalog-desktop` (a UI style) and the design prose in
`doc/design/slop-v3.md` about Claude Computer "per-visitor desktops" — which are
**per-visitor store forks**, not an OS desktop app.

**Conclusion.** For v1, a slop app cannot read your disk. §9 gives the three ways to
close that gap later, ranked, with the exact one-file change each requires.

### 2.5 The capabilities we use

Declared in `app.json`; anything not declared resolves to `null` (treat `null` as
"feature off", never as an error).

| Capability | Used for here | Declared as | Policy needed |
|---|---|---|---|
| `db` | small JSON documents: scan settings, saved views, the doc bundle, the audit trail of mutations | `{ "rules": [...] }` | — |
| `agent` | the chat panel's server-held conversation; tools run in the page | `{}` | `sample` cell |
| `sample` | fallback one-shot calls; also what the agent is billed as | `{}` | `sample` cell |
| `downloads` | "save this report / save this file" | `true` | — |
| `files` | *(not used v1)* reading another store's tree | — | — |

Plus, on the actor side, `use('sql')`, `use('db')`, `use('alarm')`, `use('time')`,
`use('storage')`, `use('log')`, and — only if we later enable the host provider —
`use('hostfs')`.

Model calls need **three** things from **three** people:
1. the app declares `agent`/`sample` in `app.json`;
2. an admin turns on the app's `sample` policy cell for your audience
   (`slop policy set ncdu sample @member on`);
3. the payer has LLM access and budget (`slop llm set <you> on --budget 200000`).
   The payer is the **visitor**, also inside an actor action; for alarms and reactors
   it is the **store** (`slop llm set store:<id> on --budget …`).

### 2.6 The agent capability, precisely

This is the mechanism the whole "single `eval()` tool" idea rides on
(`pkg/doc/topics/31-capability-agent.md`).

- `claude.use('agent')` → an object with `open(key, opts)`, `list()`, `limits()`.
- `open` **resumes or creates** a server-held session identified by `key`
  (1–200 chars). Settings — `system`, `tools`, `modelTier`, `model`, `effort`,
  `maxRounds`, `toolTimeout`, `maxTokens`, `title` — are fixed **at creation**; opening
  the same key with different settings returns the old session unchanged. Therefore
  **put the settings in the key**: `ncdu:<thread>:<tier>`.
- `session.fresh` is `true` when the server had no history. If the page has earlier
  conversation for that thread, send it once as `context`.
- **Tools run in the page.** The session sends the model's tool call down and waits.
  `execute(input, {signal, callId})` runs in your JavaScript, in the page, with your
  closures. Tool calls are serialized, timed out (`toolTimeout`), never retried.
- **Tools are registered at `open`, but the session object outlives each message**, so
  every `execute` must route to *the message currently in flight* — never capture a
  message's state in the tool definition:

```js
let current = null;               // the eval in flight, if any
const tools = [{
  name: 'eval',
  description: 'Run JavaScript against the ncdu API. `return` the value to read it.',
  inputSchema: { type: 'object',
    properties: { code: { type: 'string', description: 'async function body' },
                  note: { type: 'string', description: 'one line: what you are checking' } },
    required: ['code'] },
  execute: (input, c) => current ? current.run(input, c)
                                 : Promise.reject(new Error('no eval is running in this page')),
}];
```

- One open session holds one long-lived event stream. Keep one per visible thread;
  `close()` the rest.
- Testing without a model: `slop serve --llm fake` understands `/tool eval {"code":"…"}`,
  `/tools N …`, `/sleep MS text`, and echoes anything else. **Do not** sniff the fake
  engine and switch the page into a demo mode; that makes the tools untestable.

---

## 3. System architecture

### 3.1 Layers, top to bottom

```
UI (panes)                     — pure rendering of API results + doc() metadata
  │
API runtime (page)             — components, IR, params, docs, fragments, proxies, memo
  │
Transport                      — claude.use('slop').call(action, args)
  │
Actor actions                  — q.run, q.explain, scan.*, file.*, mutate.*, doc.*
  │
SQL index                      — fs_dirs / fs_entries / fs_errors / q_results / findings
  │
Provider port                  — walk(root) → rows          ← the only fake/real seam
```

Two design rules follow from this picture and are non-negotiable:

**Rule 1 — The API is the interface, not the UI.** The UI must contain no query logic.
Every number it displays came out of a component; every control it shows came out of a
`doc()`/params descriptor. If a feature cannot be expressed in the API, it does not
belong in the UI — because the agent could not use it either, and the agent is a
first-class user.

**Rule 2 — Aggregation happens where the data is.** Pages never receive 4 million
rows. Lists are `.top(n)`-bounded *by construction*, aggregates are computed in SQL,
and `explain()` reports the row counts and byte counts a query would touch **before**
it runs.

### 3.2 The provider port (the fake/real seam)

One Go-shaped interface, implemented twice. In v1 the actor implements it in
JavaScript; when the host provider lands it becomes a Go module and the JS one stays as
the test double.

```
walk(root, opts) → async iterator of entry batches
stat(path)       → entry
read(path, range)→ bytes
hash(path, algo) → digest
```

Rows produced, and therefore the contract:

```sql
-- one row per file, hardlink group and all
CREATE TABLE fs_entries(
  gen      INTEGER NOT NULL,   -- index generation this row belongs to
  path     TEXT    NOT NULL,
  name     TEXT    NOT NULL,
  parent   TEXT    NOT NULL,
  ext      TEXT,
  kind     TEXT,               -- magic-derived: png, zip, elf, sqlite, text, …
  size     INTEGER NOT NULL,   -- apparent bytes (st_size)
  alloc    INTEGER NOT NULL,   -- allocated bytes (st_blocks*512)
  mtime    INTEGER NOT NULL,
  mode     INTEGER,
  dev      INTEGER,
  ino      INTEGER,
  nlink    INTEGER NOT NULL DEFAULT 1,
  link_key TEXT,               -- dev:ino when nlink>1, else NULL
  err      TEXT,               -- EACCES, ELOOP, …
  PRIMARY KEY (gen, path)
);
```

Both providers must be able to fill that table. If the fake provider can produce a
row, the real one must produce the same row for the same file. That single sentence is
what makes "test on fake, ship on real" true instead of aspirational.

**Fake provider.** Deterministic generator:

```
spec: { seed, roots: ["/home/manuel"], dirs, filesPerDir, sizeDist, anomalies: [...] }
gen(spec) → { dirs: [...], entries: [...] }     // pure, no I/O, no dates, no randomness
```

Implementation notes:

- PRNG: `mulberry32(seed)` — 6 lines, stable across engines (never `Math.random()`).
- Size distribution: log-normal-ish (`size = floor(exp(mu + sigma*z))` with `z` from
  the PRNG), then clamped into `[0, maxSize]`, so the treemap looks like a real disk
  rather than a uniform rectangle soup.
- Mtimes: `base - floor(pareto() * 3 years)`, so "old stuff" queries are meaningful.
- Anomalies are **declared, not accidental**: `anomalies: [{ path, kind: "truncated-png" }, …]`
  so a test can assert on exactly the paths it created.

### 3.3 The size index (ncdu semantics, done properly)

`ncdu` is fast because it is a *single pass producing a tree of aggregates*. We keep
that, plus the things `du` gets wrong.

**What we store per file:** apparent size, allocated size, inode identity (`dev`,
`ino`), link count, magic-derived kind, error.

**What we compute per directory** (bottom-up, once per scan step):

```sql
CREATE TABLE fs_dirs(
  gen       INTEGER NOT NULL,
  path      TEXT NOT NULL,
  parent    TEXT,
  depth     INTEGER NOT NULL,
  bytes     INTEGER NOT NULL,   -- sum of descendants' apparent size, hardlinks counted once
  alloc     INTEGER NOT NULL,
  nfiles    INTEGER NOT NULL,
  ndirs     INTEGER NOT NULL,
  dup_bytes INTEGER NOT NULL DEFAULT 0,  -- bytes held by extra hardlinks (not counted in `bytes`)
  err       TEXT,
  scanned   INTEGER NOT NULL,   -- 0: not walked, 1: walked, 2: partial (errors)
  PRIMARY KEY (gen, path)
);
CREATE INDEX fs_dirs_parent ON fs_dirs(gen, parent);
CREATE INDEX fs_dirs_bytes  ON fs_dirs(gen, bytes DESC);
```

The four size numbers that people confuse, and what we show:

| Number | Formula | Question it answers |
|---|---|---|
| **apparent** | `sum(st_size)`, hardlinks once | "how big does this look?" |
| **allocated** | `sum(st_blocks*512)` | "how much disk does this actually cost?" (sparse files, compression, small-file block waste) |
| **dup_bytes** | allocated bytes of `nlink>1` entries beyond the first | "what would I free by deleting the extra links?" |
| **exclusive** | `allocated` minus everything shared with another path | "what do I free if I delete exactly this?" |

Rules that must be encoded **and tested**:

1. **Hardlinks counted once**, keyed `dev:ino`; the lexicographically-first path owns
   the bytes, the rest are recorded with `dup_bytes`.
2. **Sparse files**: `alloc << size`; the UI flags them (they are not the problem they
   appear to be).
3. **Mount boundaries**: crossing `dev` is opt-in (`opts.cross`), off by default —
   same as `du -x`.
4. **Errors are data.** `EACCES`/`ELOOP`/`ENOENT` produce a row with `err` set;
   the parent's `scanned` becomes `2` (partial). A directory we could not read must
   never render as "0 bytes".
5. **Symlinks are not followed** by default (`lstat`); `opts.follow` is explicit and
   cycle-guarded by `(dev,ino)`.

**Incremental rescan.** Directory `scanned=1` is invalidated when its `mtime` changed
since the scan (`dir_mtime` column, omitted above for brevity). Rescanning a subtree
recomputes only that subtree's `fs_dirs` row and propagates *deltas* up the `parent`
chain. This is what makes a "rescan after I deleted 8 GB" instant.

### 3.4 The validity engine

Checks are **functions with declared costs**, run in escalating order, because reading
4 GB to prove a file is fine is exactly the mistake we are trying to prevent.

| Cost class | Check | Reads | Provides |
|---|---|---|---|
| `free` | extension ↔ magic agreement | 0 (uses `kind` from index) | "this `.jpg` is a zip" |
| `free` | zero length, size 0 with mtime>0 | 0 | lock files, failed downloads |
| `free` | hardlink / duplicate candidate by `(size, name)` | 0 | candidate sets |
| `cheap` | first 4 KiB magic sniff | 4 KiB | container identification |
| `cheap` | header parse: PNG IHDR, JPEG SOF, ZIP EOCD seek, ELF header, SQLite header page count | ≤ 64 KiB + seeks | truncation for many formats |
| `medium` | tail read: JPEG `FFD9`, gzip trailer (CRC32+ISIZE), PNG `IEND`, PDF `%%EOF`, MP4 `moov` presence via `ftyp`/atom walk | ≤ 64 KiB at tail | truncation for the common media cases |
| `expensive` | full-file hash (xxh3-128 or blake3) | whole file | true duplicates |
| `expensive` | structural: zip central directory entries vs local headers; git pack idx/pack counts; UTF-8 validity of text | whole file or index | "the archive is valid, the repo is not" |

Verdicts are **cached by `(path, size, mtime, algoVersion)`**, so re-checking is free
until the file changes:

```sql
CREATE TABLE findings(
  gen INTEGER NOT NULL, path TEXT NOT NULL, check TEXT NOT NULL,
  ok INTEGER NOT NULL, verdict TEXT NOT NULL, reason TEXT,
  bytes_read INTEGER NOT NULL, cost_ms INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (gen, path, check)
);
```

### 3.5 The JS API runtime (page-side)

Detailed in §5. Its pieces:

```
grammar/        components: source, filter, map, aggregate, order, limit, validate, mutate
ir.js           frozen nodes; canonical JSON; structural hashing; DAG dedupe
registry.js     name → component descriptor (build, run-plan, doc, params, cache)
docs.js         DocNode: summary, details, params, returns, examples, tags, highlights
fragments.js    define/install/apply; method, attribute, doc-overlay, completion slots
guard.js        Proxy factory: unknown member, arity, misuse, with suggestions
memo.js         cacheKey(ir, gen) → result; TTL; explicit invalidation
runtime.js      assemble: { tree, files, where, … } + context (sql bridge, clock)
```

### 3.6 The eval harness (executes the agent's code)

`eval(code)` is a **tool that runs in the page**, so it must be sandboxed from the rest
of the page (the chat transcript, the inspector, the credentials in closures). We copy
the pattern already proven in the `bench` app:

- `/home/manuel/code/wesen/slop-computer/apps/bench/sandbox.js` — a Web Worker that runs
  each program in **QuickJS-WASM** when available, in a plain worker otherwise, with a
  host-call bridge (`{type:"call"}` / `{type:"reply"}`) so the sandbox can only do what
  the API exposes.
- `/home/manuel/code/wesen/slop-computer/apps/bench/app.js:3410-3475` — `defineAPI()`,
  `parseSig()`, `checkArgs()`, `reference()`: the API surface, its signatures, and the
  one-line-per-call reference the model reads.
- `apps/bench/app.js:3761-3812` — the eval worker pool: `api.names()`, `sigs`, `docs`,
  `long`, timeout clamped to `[1s, 120s]`, `logs`, and a `known` list used to improve
  "unknown name" errors.

What we take, what we change:

| bench does | ncdu-agent does | Why |
|---|---|---|
| flat dotted names (`files.read`) | **fluent builders** plus a small set of direct calls | the user's requirement; builders produce an IR the UI can render and the doc system can annotate |
| `sig` string + `checkArgs` | same idea, but the **proxy** reports the error (`guard.js`) | better diagnostics, no per-call wrapper |
| `doc:` string per API call | `DocNode` with params/examples/highlights, `doc()` overridable, `doc(fn)` dynamic | rich docs, autocomplete, sliders |
| one global API object | **components are values**; `doc()`, `param()`, `fragment()` are methods on every one | composability and introspection |
| `vars()`/`forget()` persistence | same | the agent's working memory across `eval()` calls |

### 3.7 The UI

> **See guide 02.** The three panes sketched here are the *content*; the actual surface is a
> dock of movable tiles with a versioned tile/UI DSL, so the agent can create views and
> inline cards. `design-doc/02-intern-guide-the-workbench-layout-tiles-and-generative-ui.md`
> replaces this section.

Three panes, one shared runtime instance per pane **only where necessary**:

1. **Navigator** — treemap path bar + sortable table (size, alloc, count, mtime,
   verdict). Clicking a directory pushes a `tree(path)` component; the breadcrumb *is*
   the component's `.at(path)` chain, so the URL can hold it (`#q=<hash>`).
2. **Inspector** — for the selected path: index facts, verdict with check list, the
   `doc()` panel for the components that produced the current view, and the "explain
   this number" button that copies `q.explain()` + doc into the agent's next context.
3. **Agent** — `claude.use('agent')` session, streaming text, a collapsible per-eval
   card (code, result, effects, ms), Stop, and an approvals sheet for destructive
   mutations.

Rendering rule: the treemap is a **pure function of a result set that is already
≤ 2,000 rows**; if a node has more children than that, it renders "…and 48,231 more
(12.4 GB)" with a button that refines the query. We never render unaggregated data.

---

## 4. Data model

Two stores, or one? **One store** for v1 (`ncdu`): its tree is the app; its tables are
the index and findings. A second store only if we want a shared "known-good fixture"
that several instances mount.

### 4.1 Where each thing lives

| Thing | Storage | Why |
|---|---|---|
| scan settings, saved views, doc bundle overrides | **documents** (`db`), e.g. `views/main`, `docs/overlay` | small, JSON, read by the page with live listeners |
| the index (dirs, entries, errors) | **SQL tables** | millions of rows, aggregates, ordering |
| query result cache | **SQL** `q_results(key, body, at, ms, rows)` | survives actor restarts, shared by page and agent |
| findings/verdicts | **SQL** `findings` | per-path evidence, joined against `fs_entries` |
| mutation audit | **documents** (`mutation/<ts>-<id>`) + SQL `plans` | human-readable history, replayable |
| agent conversation | **slop's agent session** (server-held) | do not duplicate it |

### 4.2 Migrations

`sql/001_index.sql`, `sql/002_findings.sql`, `sql/003_plans.sql` — **add only**, applied
in name order on activation. Changing a migration is a broken app; `slop app status
<store> --migrations` must match what ships.

### 4.3 Generations

Every scan writes a new `gen`. Reads default to the latest **complete** gen
(`gen_state(gen, started, finished, root, provider, spec_hash)`), so a scan in progress
never serves half a tree. Two generations coexist so `timeline` queries ("what grew
between yesterday and today") are a join, not a re-walk.

---

## 5. The JS API (the part with opinions)

Everything below is prescriptive. If you find yourself adding a method that does not
fit one of these shapes, stop and bring it to review.

### 5.1 Principles

1. **Small grammar, fluent surface.** A handful of component *kinds*
   (source, filter, fold, project, order, limit, act, doc) compose into everything else.
2. **Values are immutable and serializable.** Calling a method returns a **new**
   component; nothing mutates. The IR is data — `JSON.stringify(q.toIR())` works.
3. **Two execution modes, one grammar.** Declarative (IR/DAG, cached, explainable) and
   direct (immediate calls, for the agent's runtime probing and for mutations). A
   builder can always be used directly; some operations (writes) exist only directly.
4. **Lambdas are explicit about *when* they run.** Build-time lambdas are pure and
   serialized (they may appear in the IR and be re-run in a worker); runtime lambdas run
   on rows during execution. Two different functions, two different brands (§5.4).
5. **Everything carries documentation.** Not comments: a `DocNode` that the UI renders,
   the model reads, and the proxy uses for error messages.
6. **Errors are the documentation, inverted.** A misuse produces an error naming the
   correct usage, derived from the same `DocNode`.
7. **Cost is visible.** `explain()` returns row counts, byte reads, and whether the
   answer is cached.

### 5.2 The three usage modes

```js
// A. Declarative — builds an IR, runs at the end, cached by structural key
const q = tree('/home/manuel')
  .where(f => f.size > MB(500))
  .groupBy('ext')
  .orderBy('bytes', 'desc')
  .limit(10);
await q.run();          // → rows
q.explain();            // → { rows, bytes, cache: 'hit'|'miss', estMs }
q.doc().toPrompt();     // → what the model reads

// B. Direct — immediate, uncached, for probing and runtime decisions
await fx.stat('/home/manuel/Downloads');
await fx.read('/path', { range: [0, 4096] });
await fx.hash('/path', 'xxh3');

// C. Mutations — always plan → approve → apply
const plan = await fx.plan('trash', { of: q, confirm: 'trash 1.2 GB' });
const done = await plan.apply({ token: plan.token });
```

Rules: **A** never writes. **B** never returns more than `top` items (default 50).
**C** never happens without a token minted by a plan the human approved.

### 5.3 Component kinds and the grammar

| Kind | Verbs (examples) | Returns | Notes |
|---|---|---|---|
| **source** | `tree(path)`, `dirs(path)`, `files(...)`, `globs(...)`, `query(sql)` | component of entries | `query` is the escape hatch; it is `readOnly` |
| **filter** | `where(pred)`, `bigger('500MB')`, `older('90d')`, `ext('iso','dmg')`, `under(path)`, `not(pred)`, `dupes(opts)` | same kind | filters compose by intersection |
| **fold** | `groupBy(key)`, `sum(field)`, `count()`, `histogram(field, buckets)` | aggregate component | `key` is a string, a field name, or a build-time lambda |
| **project** | `select('path','size','verdict')`, `map(fn)` | component of rows | `map` is runtime |
| **order** | `orderBy(field, 'asc'|'desc')`, `top(n)` | same | `top` implies order+limit |
| **limit** | `limit(n)`, `sample(n, seed)` | same | total rows *before* limit is reported in `explain()` |
| **act** | `plan(op, opts)` → plan; `tag(name)`, `quarantine()` | plan / mutation | act is never part of an IR that runs automatically |
| **doc** | `doc()`, `doc({})`, `doc(fn)`, `param(...)`, `fragment(...)`, `help()` | DocNode / component | available on **every** component |
| **validate** | `probe(checks)`, `verify(opts)`, `magic()`, `truncated()` | component of verdicts | cost-classed (§3.4) |

Grammar, in the sense of what may follow what:

```
accessor  := .at(path) | .under(path)
modifier  := filter | order | limit | project | fold | validate     (any order, idempotent-ish)
terminal  := .run() | .first() | .explain() | .plan(op) | .doc(...)
meta      := .param(...) | .fragment(...) | .doc(...) | .help()
```

`run()` twice with an identical IR returns the memoized result. `.toIR()` is a DAG:
shared subexpressions collapse, and the node ids are structural hashes, so two
independently written identical queries share one cache entry.

### 5.4 Lambdas: build-time vs runtime

This distinction is the one interns get wrong. Make it explicit in the type system, in
the docs, and in the error messages.

| | Build-time lambda (`pure`) | Runtime lambda (`each`) |
|---|---|---|
| Register with | `pure(fn)` | `each(fn)` |
| Runs | while building the IR, **and again** wherever the IR is evaluated (worker, server) | once per row during execution |
| May use | its arguments, other pure functions, constants | the row, the resolved params, pure helpers |
| May not | I/O, `await`, closures over page state, `Date.now()` | I/O, closures over page state |
| Serialized as | `fn.toString()` + a hash in the IR | source, sent to the executor |
| Example | `where(pure(f => f.size > MB(500)))` | `map(each(f => ({ ...f, kb: f.size/1024 })))` |

Why so strict: an IR that captures a closure is not reproducible, cannot be cached
soundly, cannot be explained, and cannot be replayed by the agent later. `pure()`
functions are the only way we keep "same query ⇒ same answer" true.

### 5.5 Parameters (sliders) are part of the component

A parameter is declared once, used by lambdas, and rendered by the UI as a control.

```js
const big = files()
  .param('minMB', { type: 'range', min: 1, max: 50_000, step: 1, default: 500, unit: 'MB',
                    doc: 'Files at least this large' })
  .param('older', { type: 'select', options: ['any', '30d', '90d', '1y'], default: 'any' })
  .where(pure((f, cfg) => f.size >= MB(cfg.minMB)))
  .older(pure((f, cfg) => cfg.older));   // sugar; see docs
```

- `q.params()` → resolved schema (JSON-Schema-ish) **plus** current values.
- `q.bind({ minMB: 2000 })` → new component; the IR changes, the cache key changes.
- The UI renders `params()` directly; there is no parallel "form definition".
- The agent sees `params()` in the doc and can call `q.bind(...)` instead of rewriting
  the query — this is how "now try 5 GB" becomes one cheap call.

### 5.6 `doc()`: the documentation protocol

Every component — built-in or user-made — has `doc()`.

```js
q.doc()
// → DocNode {
//     summary, details (markdown), params, returns, examples, tags, seeAlso,
//     highlights: [{ path, note }], completions: [{ prefix, insert, doc }],
//     cost: { rows, bytes, cache }
//   }
```

Three forms, and their meanings:

| Form | Meaning | Use when |
|---|---|---|
| `.doc()` | **introspect**: derive the doc from the IR (what it does, its params, its cost) | always available; the UI's "?" panel; the agent's reference |
| `.doc({ summary, details, params, examples, tags, highlights })` | **attach**: return a *new* component with this documentation merged over the derived one | naming a query for reuse (`views/slowest-growth`) |
| `.doc(cfg => ({ summary: `Files over ${cfg.params.minMB} MB`, … }))` | **dynamic**: called with the resolved config (params + env) whenever the doc is needed | a component whose doc depends on its bindings |

`DocNode` is also the source of three UI features, so keep it complete:

- **Highlights**: `highlights: [{ path: 'params.minMB', note: 'above this, deletions need approval' }]`
  — the path is a pointer into the IR, so the UI can outline the exact widget/slider.
- **Autocomplete**: `completions` lists the next legal verbs for this component (from the
  grammar table), each with a one-line doc. The proxy/error layer uses the same list for
  "did you mean".
- **Rich docs**: `details` is Markdown with fenced examples; the UI renders it, the
  model gets `toPrompt()` (compact, no fences, examples truncated).

Canonical `doc()` for a custom component:

```js
const stale = files()
  .where(pure(f => f.mtime < DAYS_AGO(365)))
  .doc({
    summary: 'Files not modified in a year',
    details: 'Uses the index mtime; does not touch the disk. Pair with `verify({checks:["magic"]})` before deleting anything.',
    examples: ['await stale.limit(20).run()', 'await stale.verify({checks:["truncated"]}).groupBy("verdict").run()'],
    tags: ['cleanup', 'safe'],
    highlights: [{ path: 'where.0', note: 'mtime < now-365d' }],
  });
```

### 5.7 Fragments

A **fragment** extends components with methods, attributes, docs, and completions
without editing the core. It is the answer to "this grammar needs one more verb, but only
for media".

```js
fragments.define('media', {
  methods: {
    videos() { return this.where(pure(f => /\.(mp4|mkv|mov|webm)$/i.test(f.path))); },
    byCodec() { return this.groupBy('codec'); },          // uses index attr if present
  },
  attributes: { minSeconds: 0 },                           // shows up in params()/IR
  doc: { tags: ['media'], completions: [{ prefix: 'videos', insert: 'videos()', doc: 'only video containers' }] },
  requires: ['magic'],                                     // declared capabilities of the fragment
});

const media = fragments.use('media');        // scoped: installed on this component
const lib   = install(fragments.use('media')); // global: every component gets it
```

Rules:

- A fragment may **add** verbs/attributes/doc, never change the meaning of existing ones.
- A fragment declares `requires` (index columns, checks, provider features). If a
  requirement is missing at runtime, the verb throws `unavailable` with the requirement
  named — not `undefined is not a function`.
- Fragments are themselves documented (`fragments.doc('media')`) and appear in the
  agent's reference under their own heading.

### 5.8 Proxies: diagnostics instead of `undefined`

Every component and every API namespace is wrapped by `guard()`. Traps:

| Misuse | Without proxy | With proxy |
|---|---|---|
| `q.wher(...)` | `TypeError: q.wher is not a function` | `UnknownMember: \`wher\` is not part of files(). Did you mean \`where\`? usage: where(pred) — filters by a pure predicate` |
| `q.where()` | silently a broken IR | `ArityError: where(pred) needs 1 argument (pred); got 0 — usage: where(pred)` |
| `q.where(f => f.size > 1)` (not wrapped) | works until the IR is evaluated elsewhere, then dies | `PureRequired: lambdas passed to where() must be wrapped: where(pure(f => …)) — runtime lambdas are map()/each()` |
| `q.limit('10')` | SQL weirdness | `TypeError: limit(n) wants a number; got string "10"` |
| `q.run` (no call) | `undefined` printed | `NotCalled: run is a method — call it: run()` |
| `await q` | `{}` | `NotThenable: components are not promises; use await q.run()` |
| `fx.delete` | `undefined` is not a function | `Destructive: deletes are plans, not calls: await fx.plan('trash', {of})` |
| `q.doc().summmary` | `undefined` | `UnknownMember: DocNode has \`summary\`; keys: summary, details, params, returns, examples, tags, highlights, completions, cost` |

Implementation sketch (JS, no build step):

```js
export function guard(target, meta, state) {
  return new Proxy(target, {
    get(t, k, r) {
      if (k in t) return wrapMaybeFn(Reflect.get(t, k, r), k);
      if (k === 'then') return undefined;               // never thenable by accident
      if (state.lazy.has(k)) return state.lazy.get(k);  // fragments install lazily
      throw usageError(meta, k);                        // suggestions from meta.doc
    },
    set(t, k, v) { throw immutabilityError(meta, k); },  // components are immutable
    apply(t, thisArg, args) { return t.apply(thisArg, guardArgs(meta, args)); },
  });
}
```

The suggestion list comes from `DocNode.completions` plus the grammar's legal successors
for this kind — one source of truth for autocomplete, errors and docs.

### 5.9 Caching, cost, and why `explain()` exists

- **Key**: `blake3(canonicalJSON(ir)) + '@' + gen + ':' + providerSignature`.
  Canonical JSON = sorted keys, no whitespace, functions as `{src, hash}`.
- **Where**: server-side `q_results`. Page-side memo is an LRU of the same keys (it only
  saves a round trip).
- **Invalidation**: any new `gen`; `q.fresh()`; `q.cache('0')`.
- **What is cached**: results, `explain()` estimates, and per-path verdicts. **Never**
  file bytes.
- **`explain()` shape**:

```js
{
  rows: 1284,              // rows the plan will produce (after limit)
  scanned: 40213,          // index rows touched
  bytes: 73400320,         // bytes it will READ from disk (only for validate/probe)
  cache: 'miss',           // 'hit' | 'miss' | 'stale'
  estMs: 118,
  plan: ['tree = fs_dirs where parent=/home/manuel (1 row)',
         'entries → 40213 rows', 'filter size>500MB → 1284', 'group ext → 6', 'limit 10'],
}
```

The agent is instructed to call `explain()` before any `expensive` check, and the UI
shows the estimate next to the "Run" button. This is the difference between a toy and a
tool: *the expensive thing is never a surprise*.

### 5.10 Serialization rules

- Components: JSON-serializable, no cycles (a DAG may share nodes; `toIR()` emits a
  table + references).
- Pure lambdas: source string + hash. A power-user environment may forbid closures;
  the `pure()` wrapper throws early if the source references a captured name.
- Results: plain objects, numbers as numbers (not BigInt), paths as strings. Byte
  counts stay integers; formatting (`human()`) is a view concern, never stored.

---

## 6. Examples, simple → complex

These are the specification as much as the prose is. Every one of them should exist as
an executable doc example (they double as fixture tests).

### 6.1 One line, direct

```js
// "How big is my home directory, ignoring other filesystems?"
return await fx.dir('/home/manuel').run();
// → { path, bytes: 812_334_981_120, alloc: 744_908_226_560, nfiles: 1_284_331, ndirs: 92_441 }
```

### 6.2 A builder, and the same answer cached

```js
const q = tree('/home/manuel').where(pure(f => f.size > MB(500)));
await q.run();          // 1,284 rows → but run() returns the top 50 by default
await q.explain();      // { scanned: 1284331, rows: 1284, cache: 'miss', estMs: 7 }
await q.run();          // cache: 'hit'
```

### 6.3 Ordering, limiting, and reporting the truth about both

```js
const biggest = files().orderBy('size', 'desc').limit(20);
const { rows, total } = await biggest.run({ withTotal: true });
// total: 1_284_331  ← how many matched before limit()
```

### 6.4 Grouping: the first real question

```js
const byExt = tree('/home/manuel').groupBy('ext').orderBy('bytes', 'desc').limit(10);
const { rows } = await byExt.run();
// [{ key: 'mp4', bytes: 412e9, files: 91 }, { key: 'iso', bytes: 180e9, files: 9 }, …]
```

### 6.5 Params: the same query, driven by a slider

```js
const big = files()
  .param('minMB', { type: 'range', min: 1, max: 50_000, default: 500, unit: 'MB' })
  .param('since', { type: 'select', options: ['any', '30d', '1y'], default: 'any' })
  .where(pure((f, cfg) => f.size >= cfg.minMB * 1e6))
  .where(pure((f, cfg) => cfg.since === 'any' || f.mtime >= ago(cfg.since)))
  .doc(pure2(cfg => ({ summary: `Files over ${cfg.params.minMB} MB` })));

big.params();                    // → slider + select descriptors, ready to render
await big.bind({ minMB: 5000 }).run();   // the agent's "now try 5 GB"
```

### 6.6 A named view with authored documentation

```js
const stale = files()
  .where(pure(f => f.mtime < ago('1y')))
  .doc({
    summary: 'Cold storage candidates',
    details: ['Not modified in a year.', 'Index-only: no disk reads.', 'Verify before deleting:'].join('\n\n'),
    examples: ['await stale.limit(20).run()', 'await stale.verify({ checks: ["magic", "truncated"] }).groupBy("verdict").run()'],
    tags: ['cleanup'],
  });

await views.save('cold', stale);     // → document views/cold (IR + doc)
await views.get('cold').run();       // the agent reuses it by name
```

### 6.7 Dynamic docs: doc(x => …)

```js
const pick = ext_('mp4').doc(cfg => ({
  summary: `Video files (${cfg.params.ext})`,
  details: `Checks container validity for ${cfg.params.ext}. A container read costs ~${cfg.params.tailKB} KB per file.`,
  highlights: [{ path: 'params.ext', note: 'changing this invalidates the result cache' }],
  completions: [{ prefix: 'probe', insert: 'probe(["magic","truncated"])', doc: 'identify container and test truncation' }],
}));

await pick.doc().toPrompt();     // what the model reads for this exact binding
```

### 6.8 A fragment for media

```js
fragments.define('media', {
  methods: {
    videos() { return this.where(pure(f => /\.(mp4|mkv|mov|webm)$/i.test(f.path))); },
    moovMissing() { return this.where(pure(f => f.kind === 'mp4' && !f.hasMoov)); },
  },
  requires: ['kind'],
});

const media = install(fragments.use('media'));
const broken = await tree('/home/manuel/Videos').videos().moovMissing().top(50).run();
```

### 6.9 Validity as a pipeline, with cost declared up front

```js
const suspicious = files()
  .where(pure(f => f.size > 0 && /\.(png|jpe?g|mp4|zip|gz)$/i.test(f.path)))
  .verify({ checks: ['magic', 'truncated'], budgetMB: 64 })   // stops when budget is spent
  .where(pure(v => v.verdict !== 'ok'))
  .orderBy('bytes', 'desc')
  .limit(50);

await suspicious.explain();
// { scanned: 91_233, bytes: 67_108_864, rows: 50, cache: 'miss',
//   plan: [..., 'verify magic(cheap) + truncated(cheap→medium) with 64 MB budget → 812 suspect'] }

await suspicious.run({ withTotal: true });   // 812 suspects, top 50 returned
```

### 6.10 Duplicates in two passes (never one)

```js
// pass 1: free. size buckets, no reads
const cands = files().dupes({ by: 'size', minSize: MB(10), minCount: 2 });
await cands.explain();                 // rows, bytes: 0

// pass 2: expensive, bounded, resumable
const dups = await files()
  .dupes({ by: 'size', minSize: MB(10), minCount: 2 })
  .hash({ algo: 'xxh3', maxBytes: 8 * GB(1), resume: true })
  .groupBy('digest')
  .where(pure(g => g.count > 1))
  .run({ withTotal: true });
// [{ digest: '9f2c…', files: 3, bytes: 17.4e9, paths: ['/a.mp4', '/b(1).mp4', '/backup/a.mp4'] }]
```

### 6.11 A plan, an approval, an apply (mutation)

```js
const plan = await files()
  .where(pure(f => f.path.startsWith('/home/manuel/Downloads/') && f.size > GB(1)))
  .plan('trash', { expect: { paths: 12, bytes: 34_200_000_000 } });  // refuses if the set drifted

plan.doc();     // → what it will do, in detail; the UI's confirmation sheet renders this
const approved = await ui.approve(plan.doc().summary, plan.doc().details);  // slop shell sheet
if (approved) await plan.apply({ token: plan.token });
```

### 6.12 The agent's eval, as the tool actually receives it

```js
// the model writes this; the tool wraps it in an async function body
const home = await tree('/home/manuel').run();
const media = await tree('/home/manuel/Videos')
  .where(pure(f => /\.(mp4|mkv)$/i.test(f.path)))
  .verify({ checks: ['truncated'], budgetMB: 32 })
  .groupBy('verdict').run();

const biggestBroken = await tree('/home/manuel/Videos')
  .verify({ checks: ['truncated'], budgetMB: 32 })
  .where(pure(v => v.verdict === 'broken'))
  .orderBy('bytes', 'desc').limit(5).run();

return { home, media: media.rows, biggestBroken: biggestBroken.rows };
```

### 6.13 The complete investigation: DAG + params + docs + fragments + plan

```js
// One component tree that the UI renders as: title, 3 sliders, a table, a chart.
const investigation = fragments.use('media')
  ? dirs('/home/manuel')
      .param('width', { type: 'range', min: 1, max: 6, default: 2, unit: 'levels' })
      .param('minGB', { type: 'range', min: 0, max: 500, default: 20, unit: 'GB' })
      .param('focus', { type: 'select', options: ['media', 'code', 'archives', 'any'], default: 'any' })
      .atDepth(pure((d, cfg) => d.depth <= cfg.width))
      .where(pure((d, cfg) => d.bytes >= cfg.minGB * 1e9))
      .where(pure((d, cfg) => cfg.focus === 'any' || d.dominantKind === cfg.focus))
      .doc(pure2(cfg => ({
        summary: `Directories over ${cfg.params.minGB} GB, ${cfg.params.focus} focus`,
        params: cfg.params,          // <- the sliders, from the component itself
        highlights: [{ path: 'params.minGB', note: 'lowering this is the cheapest way to see more' }],
        examples: [
          'await investigation.run()',
          'await investigation.bind({ focus: "media" }).run()',
          'await investigation.explain()   // before any verify()',
        ],
      })))
      .verify({ checks: ['magic'], budgetMB: 16 })     // annotate, do not filter
  : tree('/home/manuel');

const { rows, total } = await investigation.run({ withTotal: true });
const doc = investigation.doc();      // the UI's title, sliders and "why" panel
render(doc, rows, total);
```

### 6.14 What an API should *not* look like (counter-example)

```js
// NO: imperative, untyped, unexplainable, un-cacheable, undocumented.
await fetch('/api/scan', { method: 'POST', body: JSON.stringify({ root }) });
const all = await (await fetch('/api/all')).json();      // 4M rows into the page
const big = all.filter(x => x.size > 5e8).sort((a,b) => b.size - a.size);
await fetch('/api/delete', { method: 'POST', body: JSON.stringify(ids) });   // no plan, no token
```

Every line of that is a bug we have already designed out: no cost estimate, no
pagination, no cache key, no documentation, and a destructive call with no approval.

---

## 7. The agent

### 7.1 Shape

- One session per thread per tier: key `ncdu:<thread>:<tier>`.
- `system`: who the agent is, the API's shape, the rules of engagement (below).
- One tool: `eval`. Nothing else. No shell, no fetch, no "delete" tool.
- `maxRounds` ~ 24, `toolTimeout` 120 s, `maxTokens` 8–16 k.
- Tools route to the in-flight message via `current` (§2.6).

### 7.2 System prompt (draft — iterate in `prompts/system.md`)

```
You are the disk analyst inside ncdu-agent. You answer questions about a cached
filesystem index and, when it matters, about the actual bytes of a few files.

You act through ONE tool: eval(code). The code is the body of an async function.
Use `return` to return a value; the last expression is not returned. console.log
comes back with the result. Your variables persist between evals in this thread:
`vars()` lists them, `forget(name)` drops one.

The API is a fluent builder over a small grammar (sources, filters, folds, order,
limit, validate, plan). Every component has .doc(); read it when unsure. Numbers
are evidence only if a call returned them.

Rules:
1. Never claim a size you did not get from a call. Quote the component and its params.
2. Before any check that reads bytes, call .explain() and say what it will cost.
3. Lists are bounded: use .top(n)/.limit(n) and report the total separately.
4. Deletions are plans: build the plan, show it, and stop. A human approves.
5. If a component does not exist, say so; do not invent verbs.
6. Prefer a cached aggregate over a walk. Prefer the index over bytes.
```

### 7.3 The eval contract

| Concern | Rule |
|---|---|
| Isolation | QuickJS worker (`sandbox.js`), no DOM, no network, no storage; only the injected API |
| Timeout | `toolTimeout`, abort via `signal`; worker restarted on timeout, variables restored from the last JSON snapshot |
| Persistence | JSON-serializable top-level `const`/`let`/`function` snapshot per eval; `vars()`, `forget()` |
| Result size | server cuts at 16,000 chars; we additionally `.top()`-bound inside the API |
| Errors | `{kind, message, usage, near}` — the model gets `usage:` and a suggestion, so it self-corrects |
| Side effects | only through `plan()` + token; eval may read anything the viewer may read |
| Logs | `console.log` returned, plus `ms`, plus `effects` (rows touched, bytes read, cache hits) |

### 7.4 The per-eval card in the UI

Show, for every eval: the code (collapsed), the status, the returned value (or error with
its `usage:` line), `effects` (rows, bytes read, cache), and `ms`. The card is the
audit trail; the human must be able to see *what the agent actually did*, not just what
it said.

### 7.5 Context the page pushes each message

`session.send(text, { context })` — keep it small and structured:

```js
{
  view: 'files() · minMB=500 · ext=mp4 · top 20',
  params: { minMB: 500, ext: 'mp4' },
  selection: '/home/manuel/Videos/2024-05-talk.mp4',
  totals: { bytes: 812e9, files: 1284331, dirs: 92441 },
  lastExplain: { rows: 1284, bytes: 0, cache: 'hit' },
}
```

Not the rows themselves — the agent can ask for them with `eval`.

---

## 8. Implementation plan

Each phase ends at a **visible feature**, not at a file. Commit at the end of each
phase; do not accumulate.

> **UI phases are in guide 02.** P4.5 (dock shell), P5 (tile spec + renderer), P5.5 (the rest
> of the block kinds), P6 (inline chat cards), P7 (agent tile creation), P8 (block fragments),
> P9 (hardening) slot in after P4 and run alongside P6–P8 of this list.

### P0 — Skeleton app that activates

```bash
slop store new ncdu
slop push ./ncdu-app --store ncdu
slop store new ncdu1 --app ncdu --type ncdu
slop mount set apps.localhost:18300 /ncdu ncdu1
```

Files: `app.json`, `index.html`, `actor.js`, `sql/001_index.sql`.
Done when: `slop app status ncdu` is clean and the page renders "no index yet".

### P1 — Fake provider + index (the hard, unglamorous core)

- `fake/spec.js` (seed, distributions, anomalies), `fake/pure.js` (mulberry32).
- `actor/scan.js`: `walk()` generator over the generated tree → `fs_entries`,
  `fs_dirs` (bottom-up), `fs_errors`; hardlink and sparse handling.
- `setup(ctx)` generates the default fixture (`seed: 42`) and marks gen 1 complete.
- Actions: `scan.start`, `scan.step` (alarm-driven, ≤ 1 s of work per turn),
  `scan.status`.
- Done when: `slop call ncdu1 scan.status '{}'` reports a complete generation with
  plausible totals, and `slop call ncdu1 sql '{"q":"select count(*) …"}'` matches.

### P2 — Query actions

`q.run` (plan → SQL), `q.explain` (row/byte estimate from the plan + index stats),
`q_results` caching with generation keys. Only what the API needs: filter, group, order,
limit.

Done when: `slop call ncdu1 q.run '{"ir":…}'` returns the same rows as the page would,
and a second call reports `cache: hit`.

### P3 — API runtime (page) without docs

`sources`, `where`, `groupBy`, `orderBy`, `limit`, `top`, direct `fx.*` calls.
Proxies report unknown members and arity. Done when a table renders from a builder.

### P4 — Documentation system

`DocNode`, `doc()`, `doc({})`, `doc(fn)`, `param()`, `params()`, generated reference
(`api.reference()`), autocomplete list, highlight paths. Done when the UI renders its
controls *from* `params()` and its help panel *from* `doc()`.

### P5 — Eval sandbox + agent

`sandbox.js` (QuickJS worker, bridge), `tools/eval.js`, session wiring, per-eval cards,
system prompt. Done when, with `--llm fake`, `/tool eval {"code":"return await tree(\"/home/manuel\").run()"}`
renders a card with a real number.

### P6 — Validity engine

`probe`/`verify` with cost classes, `findings` table, budget handling, truncation
checks for the six formats we care about, duplicate two-pass. Done when the fixture's
18 declared anomalies are all found, and nothing else is flagged.

### P7 — Mutations with plans

`plan()` → token → `apply()`, `ui.approve` sheet, audit documents, refusal on drift
(`expect`). Done when a planned trash of 3 fixture files changes the index and writes an
audit record, and a re-apply of the same token refuses.

### P8 — Real-disk provider (deferred; see §9)

Only after the above is boring. This is where the slop question is answered for real.

### 8.1 Suggested file layout

```
ncdu-app/
  app.json
  index.html
  ui/ table.js treemap.js chat.js inspector.js docpanel.js
  api/ runtime.js grammar.js ir.js registry.js docs.js fragments.js guard.js memo.js
  eval/ sandbox.js bridge.js scope.js
  actor.js                     # thin: wires modules, defines actions
  actor/ scan.js index.js query.js verify.js mutate.js docs.js
  fake/ spec.js pure.js
  sql/ 001_index.sql 002_findings.sql 003_plans.sql
  prompts/system.md
  test/ fixtures/*.json golden/*.json  (committed, deterministic)
```

---

## 9. Does this require a slop-computer change?

Short answer: **not for v1; yes, later, and it is one narrow change.**

### 9.1 What v1 needs from slop — and already has

| Need | Provided by | Status |
|---|---|---|
| host a page with a JS runtime | live host + sandbox origin, `window.claude` | ✅ |
| server-side code with SQL and alarms | actor + `use('sql')`, `use('alarm')` | ✅ |
| server-held conversation with page-side tools | `claude.use('agent')` | ✅ |
| model access with budgets | `sample`/`agent` policy + `slop llm set` | ✅ |
| deterministic test disk | our fake provider | ✅ (ours) |
| test the agent with no model | `slop serve --llm fake` | ✅ |
| read the host disk | — | ❌ |

### 9.2 The change, when we want real disks (recommended shape)

One module in the actor catalog, plus one server switch. Everything else already exists
— `pkg/actor/catalog.go:56` defines `Module{Name, Class, Config, Doc, TypeScript, Load}`
and `pkg/actor/builtins.go:24-33` shows exactly how `fs` is registered. A `hostfs`
module would be class **`scoped`** (`pkg/actor/catalog.go:27-33`): "reaches outside the
store through a slop backend that checks every call. Needs a grant."

```go
// pkg/actor/hostfs.go  (new)
type HostFSConfig struct {
    Roots    []string `json:"roots"`    // absolute prefixes; a call must resolve inside one
    ReadOnly bool     `json:"readOnly"` // default true; writes need an explicit second grant
    MaxRead  int      `json:"maxRead"`  // bytes per read call
    Cross    bool     `json:"cross"`    // allow crossing device boundaries
}
func (c *HostFSConfig) Validate() error { /* absolute, cleaned, no "..", no symlink escape */ }

// pkg/actor/builtins.go (registration beside fs)
m.Register(Module{Name: "hostfs", Class: ClassScoped, Config: HostFSConfig{}, TypeScript: hostFSTS,
    Doc: "The host's disk, read-only, confined to configured roots. Scoped: needs an app grant.",
    Load: func(s Setup) goja.Value { return s.Actor.hostfsModule(*s.Config.(*HostFSConfig)) }})
```

Gated by the server, because it breaks slop's central promise ("an actor runs with the
slop process's privileges", `pkg/actor/catalog.go:6-8`):

```yaml
# slop.yaml
actors:
  hostfs: { enabled: false }     # default: the module does not exist on this server
```

and granted per app, per root:

```bash
slop app trust ncdu hostfs --config '{"roots":["/home/manuel"],"readOnly":true,"maxRead":1048576}'
```

Cost: one new Go file (~400 lines), one registration line, one config key, one help
page (`pkg/doc/topics/…`), one test. No changes to the page runtime, the agent, the
store, or the CLI verb table.

**Caveat that shapes the module:** the 5 s turn limit applies. Even with `hostfs`, the
walk must be resumable and alarm-driven — exactly what P1 builds. That is why the fake
provider is not throwaway work: the provider contract and the incremental scanner are
the same in both worlds.

### 9.3 What would *not* work as a change

- **Making `fs` the host's disk.** `fs` is class `own`, on by default, and its whole
  point is being a sandbox. Changing it silently widens every app on every server.
- **Giving verbs `fs`.** Verbs run on the user's machine with their token; adding `fs`
  is a bigger hole than the module above and does not help the agent (tools run in the
  page, not in the CLI).
- **A "desktop build".** There is none today (§2.4). Building one is strictly larger
  than the module, for the same capability.

### 9.4 Alternative without any slop change

A **local sidecar**: `ncdud` (a small Go binary) listening on `127.0.0.1:9NNN`,
doing the walk and the byte reads, exposing four endpoints. The actor reaches it with
`use('fetch')` (30 s, 10 MiB per call, origins allowlisted in `app.json` under
`slop.fetch`, plus the `fetch` policy):

```json
{ "slop": { "fetch": ["http://127.0.0.1:9876"] } }
```

```js
// actor action
async run(ctx, { path }) {
  const r = await fetch('http://127.0.0.1:9876/read?path=' + encodeURIComponent(path) + '&max=65536');
  return await r.json();
}
```

Works, ships today, and is how you could demo on a real disk next week. Costs: a
process to install and keep alive, a shared secret (use `use('secrets')`), CORS/origin
hygiene, and the actor becomes a proxy for bytes (each read is a round trip through a
turn). Keep it as the fallback plan; do not build it before P6.

### 9.5 Decision

| Option | Slop change | Ships today | Cost | Verdict |
|---|---|---|---|---|
| Fake provider (v1) | none | yes | our own code | **do this now** |
| `hostfs` module | ~1 file + config key | after a slop PR | small | **the intended real-disk path** |
| Local sidecar + `fetch` | none | yes | a daemon + secrets | fallback for a quick real-disk demo |
| Desktop build | large | no | large | no |

---

## 10. Testing

**Determinism first.** Every test runs against a fixture spec, never against a real
disk. The fixture generator must be reproducible byte-for-byte across engines, so it
uses its own PRNG and its own time base.

| Layer | Test | Assertion |
|---|---|---|
| fake provider | generate spec → index | exact row counts, exact `bytes/alloc/dup_bytes` for 6 hand-computed trees |
| index | hardlinks, sparse, cross-device, EACCES, symlink loop | one test each; a comment in the test names the rule it protects |
| query | plan → SQL | golden results for 20 IRs; `explain()` numbers match actual scanned rows |
| cache | same IR twice, then new gen | hit, hit, miss |
| API | proxies | each misuse in §5.8 produces its named error class and a suggestion |
| docs | `doc()` on every built-in | every component has `summary`, ≥1 example, and params that validate against their own defaults |
| eval | sandbox | timeout, abort, 16 k cut, `vars()` round-trip, unknown-name error carries `usage:` |
| agent | `--llm fake` | `/tool eval {"code":"return 1+1"}` → card with `2`; `/tools 3 …` → truncated:true |
| anomalies | fixture's 18 declared anomalies | found, classified, with the right cost class |
| UI | Playwright, inside the app frame | table renders ≤ 2,000 rows; sliders re-run the query; doc panel matches `doc()` |

Browser testing note (from `slop help building-apps`): the app lives in a **frame** on
the sandbox origin. Use `page.frames()`, check the DOM before trusting a screenshot, and
expect frames to go stale after a reload.

Commands you will use constantly:

```bash
slop serve --local --llm fake --data ./data --admin-email admin@example.com --pidfile ./data/server.pid
slop auth login --local admin@example.com --server http://slop.localhost:18300
slop dev ./ncdu-app --app ncdu                 # push to draft on every save
slop app status ncdu && slop app logs ncdu
slop call ncdu1 scan.status '{}'
slop call ncdu1 q.explain '{"ir":…}'
slop llm set @member on --budget 200000
```

---

## 11. Risks and open questions

| Risk | Why it matters | Mitigation |
|---|---|---|
| API design churn | the API *is* the product; changing it breaks docs, UI, prompts, and cached IRs | freeze the grammar in P3; version the IR (`ir: 1`) and refuse unknown ops loudly |
| `doc()` becoming decoration | if docs are not consumed by UI **and** prompt, they rot | one `DocNode`; UI and agent both read it; a test fails if an example does not run |
| 5 s turns | a scan that blocks turns makes the app feel dead | P1 ships the alarm-driven resumable walk *before* anything else |
| agent over-deletion | a model with a `plan()` in reach | plans + tokens + `ui.approve` + `expect` drift check; never a direct write API |
| result truncation | 16 k cut silently loses rows | `.top()` by construction; `withTotal`; the prompt requires reporting totals |
| fake/real divergence | the seam is only real if both fill the same rows | contract tests run the same assertions against both providers (§9.2) |
| LLM budget | agent rounds are metered | `limits()` checked before opening; show remaining budget in the chat header |

Open questions for the human:
1. Is `trash` acceptable as the only destructive verb (never `unlink` directly)?
2. Do we want a second store ("known-good corpus") for shared fixtures, or is one app
   store enough?
3. Which six container formats get `truncated()` in P6? (Recommend: png, jpeg, gif,
   gzip, zip, mp4.)

---

## 12. Reference

### 12.1 Files to read in slop-computer (absolute paths)

| Path | Why |
|---|---|
| `/home/manuel/code/wesen/slop-computer/pkg/actor/actor.go:35-37` | `TurnLimit`, `IdleTimeout`, `CallTimeout` — the numbers that shape everything |
| `/home/manuel/code/wesen/slop-computer/pkg/actor/catalog.go:1-90` | module classes, `Module`, `Setup`, `Grant` — how a new module is added |
| `/home/manuel/code/wesen/slop-computer/pkg/actor/builtins.go` | registration of `database`, `express`, `fs`, `path`; the exact pattern for `hostfs` |
| `/home/manuel/code/wesen/slop-computer/pkg/actor/memfs.go` | proof that actor `fs` is in-memory |
| `/home/manuel/code/wesen/slop-computer/pkg/jseval/worker.go` | eval worker limits and the isolation model |
| `/home/manuel/code/wesen/slop-computer/apps/bench/app.js:3410-3475` | `defineAPI`, `parseSig`, `checkArgs`, `reference()` — the API-table pattern |
| `/home/manuel/code/wesen/slop-computer/apps/bench/app.js:3700-3820` | the eval worker pool, `api.names()/sigs/docs`, timeouts |
| `/home/manuel/code/wesen/slop-computer/apps/bench/sandbox.js` | QuickJS-in-worker with a host-call bridge |
| `/home/manuel/code/wesen/slop-computer/apps/bench/actor.js` | a real actor with actions, SQL, and an agent-facing surface |
| `/home/manuel/code/wesen/slop-computer/pkg/doc/topics/31-capability-agent.md` | the agent contract, verbatim |
| `/home/manuel/code/wesen/slop-computer/pkg/doc/topics/40-actors.md` | the actor contract, verbatim |

### 12.2 Slop facts this design depends on (checklist)

- [ ] Actor turns are 5 s of JS; an `await` on real I/O ends a turn.
- [ ] Actor globals die after 60 s idle: state goes in SQL/documents.
- [ ] The page runs on a per-store sandbox origin and reaches slop only via `claude.use`.
- [ ] `claude.use('agent')` tools `execute` **in the page**, registered at `open`,
      routed to the in-flight message.
- [ ] `agent`/`sample` need: declaration + policy cell + payer's LLM budget.
- [ ] `null` from `claude.use` means "feature off for this viewer", not an error.
- [ ] Static assets are immutable by snapshot URL; app pages are always fresh.
- [ ] Migrations are add-only; changing one breaks activation.

---

## Appendix A — fixture spec (v1)

```js
{
  seed: 42,
  base: '/home/manuel',
  roots: [
    { path: 'code',    dirs: 4_000, filesPerDir: [0, 40],  sizeDist: [9, 1.2], kinds: ['text','js','go','node_modules'] },
    { path: 'Videos',  dirs: 30,    filesPerDir: [0, 60],  sizeDist: [27, 1.6], kinds: ['mp4','mkv'] },
    { path: 'Downloads', dirs: 1,   filesPerDir: [0, 400], sizeDist: [23, 1.9], kinds: ['mixed'] },
    { path: '.cache',  dirs: 900,   filesPerDir: [0, 300], sizeDist: [14, 1.3], kinds: ['binary'] },
  ],
  hardlinks: 3,
  sparse: [{ path: 'Downloads/vm.img', size: 40 * GB(1), alloc: 512 * MB(1) }],
  errors: [{ path: 'code/private', err: 'EACCES' }],
  symlinkLoops: [{ path: 'code/loop → code' }],
  anomalies: [
    { path: 'Downloads/talk.mp4',        kind: 'truncated-mp4' },
    { path: 'Downloads/photo.png',       kind: 'truncated-png' },
    { path: 'Downloads/shot.jpg',        kind: 'truncated-jpeg' },
    { path: 'Downloads/data.gz',         kind: 'bad-gzip-trailer' },
    { path: 'Downloads/release.zip',     kind: 'missing-eocd' },
    { path: 'Downloads/report.pdf',      kind: 'no-eof' },
    { path: 'Downloads/image.jpeg',      kind: 'actually-a-zip' },
    { path: 'Downloads/empty.iso',       kind: 'zero-byte' },
    /* … 18 total; every one is asserted by a test … */
  ],
}
```

## Appendix B — the two lambdas, side by side

```js
// pure: build-time. Serialized into the IR, re-run by any executor.
const bigMp4 = tree('/x').where(pure(f => f.size > MB(500) && /\.mp4$/.test(f.path)));

// each: runtime. Runs per row in the executor; not part of the cache key's meaning.
const withHuman = bigMp4.map(each(f => ({ path: f.path, gb: +(f.size / 1e9).toFixed(2) })));

// wrong, and the proxy says so:
try { tree('/x').where(f => f.size > 1) }
catch (e) { e.message }  // "PureRequired: wrap build-time predicates in pure(…)"
```

## Appendix C — glossary of our own terms

| Term | Meaning |
|---|---|
| **gen** | one immutable generation of the index; reads default to the newest complete gen |
| **entry** | one filesystem row (file, symlink, error) |
| **alloc / apparent / dup / exclusive** | the four size numbers (§3.3) |
| **verdict** | `ok · suspicious · broken · unknown`, with the checks that produced it |
| **cost class** | `free · cheap · medium · expensive` — declares bytes read |
| **component** | an immutable value in the grammar that builds IR |
| **IR / DAG** | the serializable query plan; structural-hash keyed |
| **pure / each** | build-time vs runtime lambda brands |
| **fragment** | a packaged extension to components (methods, attributes, docs) |
| **DocNode** | the documentation value every component returns from `doc()` |
| **plan** | a proposed mutation with a token; applies only after approval |
| **provider** | the fake/real seam: fills the index rows |
