---
Title: 'Does ncdu-agent need slop-computer changes? Requests, with evidence'
Ticket: NCDU-001
Status: active
Topics:
    - slop
    - filesystem
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Answer to 'does this need slop-computer modifications?', written after the app ran: one required change (a scoped hostfs module) for real disks, four small optional improvements found while building, and the list of things that turned out not to need changes."
LastUpdated: 2026-12-13T16:40:00-05:00
WhatFor: "Deciding whether to open slop work, and giving a slop maintainer a precise, evidence-backed list."
WhenToUse: "Before planning real-disk support, or when triaging friction met during app development."
---

# Does ncdu-agent need slop-computer changes?

Written **after** building and running the app (not from the design), against
`/home/manuel/.local/share/slop-local` (local server, `--local --llm pi`) and the
source at `~/code/wesen/slop-computer`.

**Short answer.** For everything that exists today: **no**. To make it a tool that reads a
**real** disk instead of the fixture: **yes, exactly one change** — a `scoped` `hostfs`
module (one Go file, one registration, one server switch, one per-app grant). Four small
optional improvements are worth doing because they cost an app author time every day.

---

## 1. Required for real disks: one module

### 1.1 What is missing

A page-only slop app cannot read the host's disk. Three independent facts:

| Fact | Evidence |
|---|---|
| the actor's `fs` is an in-memory tree | `pkg/actor/builtins.go:29-31` — *"…never the host's disk; it follows the turn and empties on restart"*; implementation `pkg/actor/memfs.go` |
| `slop eval` has no filesystem | `pkg/jseval/worker.go` — workers expose `slop.*` verbs only |
| app verbs have no filesystem | `slop help app-verbs` — `require("fs")` → `Invalid module` |

So the scan, the `stat`, and the byte reads must happen *somewhere else*. For v1 that
"somewhere else" is a deterministic fake (`lib/fake.js`), which is also what the tests use.

### 1.2 The change

Add a module to the actor catalog, exactly where `fs` is registered
(`pkg/actor/builtins.go:24-33`, catalog types in `pkg/actor/catalog.go:56-73`):

```go
// pkg/actor/hostfs.go (new, ~400 lines)
type HostFSConfig struct {
    Roots    []string `json:"roots"`    // absolute; a call must resolve inside one
    ReadOnly bool     `json:"readOnly"` // default true
    MaxRead  int      `json:"maxRead"`  // bytes per read
    Cross    bool     `json:"cross"`    // cross device boundaries (default false)
}
func (c *HostFSConfig) Validate() error // absolute, cleaned, no "..", symlink escape resolved before the root check

func (s Setup) hostfsModule(c HostFSConfig) goja.Value // stat/readDir/lstat/read/hash, confined to Roots
```

```go
// pkg/actor/builtins.go
m.Register(Module{Name: "hostfs", Class: ClassScoped, Config: HostFSConfig{}, TypeScript: hostFSTS,
    Doc:  "The host's disk, read-only, confined to the roots an admin granted.",
    Load: func(s Setup) goja.Value { return s.Actor.hostfsModule(*s.Config.(*HostFSConfig)) }})
```

Class **`scoped`** is the right one: `catalog.go` describes it as *"reaches outside the
store through a slop backend that checks every call. Needs a grant."* No new machinery is
required beyond the module itself.

Gates, both of them:

```yaml
# slop.yaml — default off: this breaks slop's central promise that an actor runs with the
# process's privileges (catalog.go:6-8), so a server must opt in.
actors:
  hostfs: { enabled: false }
```

```bash
slop app trust ncdu hostfs --config '{"roots":["/home/manuel"],"readOnly":true,"maxRead":1048576}'
```

### 1.3 What it must not be

- **Not** "make `fs` real". `fs` is class `own`, on by default; changing it widens every
  app on every server without a grant.
- **Not** `fs` for app verbs. Verbs run on the user's machine with their token; that is a
  bigger hole and it does not help the agent, whose tools run in the page.
- **Not** a desktop build. There is none in the repository (no Tauri/Wails/Electron, no
  `slop desktop`); building one is strictly larger than the module.

### 1.4 The limit this change does not remove

The actor turn is **5 s of JavaScript** (`pkg/actor/actor.go:35`). Even with `hostfs`, a
walk must be resumable and alarm-driven, which is exactly how `actor.js` already does it
(`scan.start` schedules `alarm.at(now+1,'scan.step')`; `scanStep` writes and completes a
generation). The fake provider was not throwaway work: it forced that shape early.

Optional, and cheap if the module is being touched anyway: expose the turn limit in
`slop.yaml` (`actors.turnLimit`), since `Manager.TurnLimit` exists but is in-process only
(`pkg/actor/manager.go:59-97`). A 20 s turn would let a real scan do 4× the work per turn.

---

## 2. Optional, but they cost an app author time

### 2.1 Document path rules are two rules, and the docs say one

`ui/layout/<id>` fails with `… has 3 segments: a document path has an even number`, and
`ui/layouts/{self}/main` fails with `{self} must be the last segment`. The only valid
shape is `<collection>/{self}`, i.e. `layout/{self}`. Both errors are good; the *docs* do
not mention either rule where a person looks for them (`slop help capability-db`,
`building-apps` §"`{self}` rules").

**Ask:** one paragraph in `capability-db` and in `building-apps`: "a document path is
`collection/doc` (even segments) and a rule's `{self}` must be last". Cost to find: two
pushes and two failed page loads.

### 2.2 A guest cannot write its own `{self}` document

As a guest, `db.doc('layout/vis_…').set(…)` answers
`invalid_argument: this viewer cannot write "layout/vis_…"`. The app falls back to
`localStorage`, which works, but "my layout follows me" silently stops being true for
anyone not signed in — and guests are the default audience for a shared tool.

**Ask:** decide whether `{self}` should include a guest's own `vis_` id. If yes, it is a
rule-evaluation change (not a new concept); if no, say so in the docs, because the current
behaviour is surprising rather than obviously wrong.

### 2.3 `slop.visitor()` returned `{}`; `user.me()` is the way

`(await claude.use('slop')).visitor()` gave an empty object in the page runtime, while
`(await claude.use('user')).me()` returned `{id, name, audience, level, guest, llm, …}`.
Guide 01 was written from the docs and says `slop.visitor()`.

**Ask:** either make `visitor()` return what the docs describe, or fix `capability-slop`.

### 2.4 There is no page-side sandbox helper

The agent's code must run outside the page's closures; I wrote a Web Worker with an RPC
bridge (`ui/eval-worker.js`, ~140 lines) because `apps/bench/sandbox.js` does the same
thing. Two apps, two copies.

**Ask:** a `window.claude.sandbox(code, api)` (or a documented pattern) would remove a
duplicated 140-line file per agent app. Not urgent; worth a ticket.

---

## 3. What turned out **not** to need changes

Everything below was suspected during design and proved fine in practice:

| Suspected need | Reality |
|---|---|
| a build step / bundler for a page | none: classic `<script>` files with a UMD wrapper work in both the browser and the actor's `require` |
| a custom verb for the app | not needed: actor actions + `claude.use('slop').call()` cover the page |
| a server-side JS sandbox for agent code | the page's Worker is enough; `slop eval` workers are for server-side programs |
| more than 8 turns for a tile | one `q.runMany` per tile, deduped and bounded at 3.5 s |
| a change to make generated UI safe | no: the spec is data, validated server-side, and the renderer never evals |
| extra capabilities for tiles | `db` (documents) + the actor is enough; `agent` covers the chat |
| a change for inline chat cards | no: markdown + fenced blocks + a link table, all page-side |
| `sample` for the agent | `agent` is the capability; `sample` is only its policy cell and its fallback |

---

## 4. If you open the work, here is the order

1. `hostfs` module + server switch + grant (the only blocker for real disks).
2. Doc paragraph for §2.1 (ten minutes, saves the next person two pushes).
3. Decision on §2.2 (guest `{self}`), because it changes an app-visible contract.
4. `visitor()` vs `me()` (§2.3) — a doc fix or a runtime fix, whichever is true.
5. Sandbox helper (§2.4) — only if a third agent app appears.

## 5. Verification used for this document

Local server `http://slop.localhost:18300` (`--local --llm pi`, data
`~/.local/share/slop-local`, admin `jig@example.test`), app store `ncdu`, instance
`ncdu1`, mount `apps.localhost:18300/ncdu`:

- `slop app status ncdu` → `broken: ""`
- `slop app logs ncdu` → `seeded generation 1 1094 files 117023115066 bytes`
- `slop call ncdu1 file.verify …` → the seven declared anomalies classify correctly
- browser: guest sees the app; signed in as `jig@example.test` the agent answers with
  real model calls and creates a tile (`▤ Top 5 files — size & integrity verdict`)
- the remote test stores (`ncdudata`, `ncdu1`) and the `/ncdu` mount on
  `apps.slop.yolo.scapegoat.dev` were **deleted**; this ticket is local-only.
