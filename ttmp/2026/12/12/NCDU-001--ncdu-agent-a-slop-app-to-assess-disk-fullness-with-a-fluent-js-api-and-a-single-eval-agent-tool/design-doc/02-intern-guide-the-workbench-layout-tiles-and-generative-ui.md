---
Title: 'Intern guide 02: the workbench layout, tiles and generative UI (agent-made reports, stats, inline cards)'
Ticket: NCDU-001
Status: active
Topics:
    - slop
    - js-api
    - agent
    - ui
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Second intern guide: the ncdu-agent UI. A form-skate-workbench-style dock (tile/split tree, draggable gutters, per-viewer layout), a versioned Tile/UI DSL that both people and the agent write, the renderer architecture that keeps every number bound to a query, and the inline-in-chat path (fenced tile/stat/query/svg blocks and ncdu: links)."
LastUpdated: 2026-12-12T16:20:00-05:00
WhatFor: "Building P4.5-P9: the dock, the tile spec, the renderer, the block-kind registry, agent tile creation, reports, inline cards, tests."
WhenToUse: "Read after design-doc/01; this document assumes its vocabulary (components, IR, doc(), eval, plan)."
---

# Intern guide 02: layout, tiles and generative UI

Guide 01 designed the *machine*: a cached size index, a fluent query API, and an agent
whose only tool is `eval()`. This guide designs the *surface*: how the app is arranged,
how the agent (and the person) compose **new views of the data** — tiles with reports
and stats — and how a single number or a whole report can appear **inline in the chat**.

The layout is inspired by `form-skate-workbench` (the zip the requester pointed at: the
`…-full(2).zip` name does not exist on this machine, `~/Downloads/form-skate-workbench-full.zip`
does). That workbench already solved three problems we need:

1. **A dock of tiles** with tabs, draggable gutters, split/join, and a layout that
   survives reloads — a small, serializable tree.
2. **An agent with one `eval` tool** whose answers are markdown, and whose markdown can
   *act on the app* through `lab:` links and rendered figures.
3. **A results view** (Experiments) that turns arbitrary rows into a table plus a small
   scatter plot, with x/y/series chosen by the person.

We copy the *shapes* and change the *authority*: in form-skate the agent edits code; in
ncdu-agent the agent **creates documents that render as UI**. That difference is the
whole of this document.

---

## 1. What is new, relative to guide 01

| Guide 01 | Guide 02 (this) |
|---|---|
| index, providers, validity, query API, eval sandbox | dock layout, tile specs, renderer, inline cards |
| "the API is the interface, not the UI" | the UI is *mostly* generated: tiles are data |
| three panes sketched (§3.7) | a real dock with tabs, splits and dynamic views |
| the agent answers in text | the agent answers in text **and** ships views |

Two rules from guide 01 still govern everything here:

- **No query logic in the UI.** A tile block never computes; it *binds* to a component
  (guide 01 §5) and renders the result.
- **Every number is evidence.** Every block carries the query that produced it, so the
  UI can explain it and the agent cannot invent one.

---

## 2. The reference: what form-skate-workbench actually does

Read these files before you write anything:

| File | Lines | What it is |
|---|---|---|
| `formskate/app/ui/dock.jsx` | 176 | the layout tree, the drag targets, `normalize()` — **the core idea** |
| `formskate/app/ui/app.jsx` | 150 | `LAYOUTS`, `KNOWN`, `NEAR`, the view registry, focus requests |
| `formskate/app/ui/agent.jsx` | 217 | `eval`, YAML result formatting, snapshots, markdown answers |
| `formskate/app/markdown.js` | 158 | `lab:` links, KaTeX, fenced `svg` figures |
| `formskate/app/host.js:358-402` | ~45 | the `lab:` **link dispatch table** — a URL DSL that drives the app |
| `formskate/app/ui/panels.jsx:333-375` | ~45 | `ResultTable` + `Scatter`: rows → table + plot |
| `formskate/content/docs/00-workbench-tour.md` | 63 | the user-facing description of tiles and views |

### 2.1 The layout is a tree of two node kinds

```js
tile(views, active)  → { t: 'tile', id: 't…', views: ['code','notes'], active: 'code' }
split(dir, kids, sizes) → { t: 'split', id: 's…', dir: 'row'|'col', kids: [...], sizes: [0.36, 0.64] }
```

`dock.jsx:6-9`. That is the entire grammar. Everything else is operations on it:

| Operation | Signature | Behaviour |
|---|---|---|
| `tilesOf(n)` | → `Tile[]` | every tile in the tree |
| `tileOf(n, view)` | → `Tile \| null` | which tile holds a view |
| `openViews(n)` | → `string[]` | every view currently open |
| `moveView(layout, view, tileId, index, known)` | → layout | drag a tab; removes from source, inserts at index, normalizes |
| `splitWith(layout, view, tileId, side, known)` | → layout | drag onto an edge: replace the target with a split containing a new tile |
| `closeView`, `activate`, `addView(layout, view, known, nearViews)` | → layout | tab close, tab select, open a new view near its neighbours |
| `normalize(n, known)` | → layout | **the invariant restorer** |

`normalize()` (`dock.jsx:20-44`) is the piece interns under-estimate. It enforces, in one
pass:

- views that are unknown or duplicated are **dropped**;
- `active` must be one of the tile's views, else the first;
- empty tiles are dropped (unless it is the tile being kept alive during a move);
- a split with one remaining child **collapses into that child**;
- two nested splits in the same direction **merge**, with their `sizes` multiplied;
- `sizes` are renormalized to sum to 1 (guarding against `NaN`/`0`).

Every mutating operation ends with `normalize`. That is why arbitrary drag-and-drop can
never produce an invalid tree — an important property when a *model* will also be
mutating the layout (§7).

### 2.2 The view registry, and how a view gets opened

`app.jsx:15-16`:

```js
const KNOWN = ['notes','docs','book','code','agent','reference','stage','graph','ir',
               'traces','events','params','experiments'];
```

`KNOWN` is the *only* list that decides what a layout may contain. Views are described
once (`app.jsx:57-73`) as `{ id, title, about, badge? }` — the same descriptor drives the
tab label, the tooltip, the Layout menu, and the About list.

Opening a view is a **request**, not a callback (`app.jsx:39-49`): `host.focus({view})`
bumps `host.focusReq`; `App` sees the new request, and either activates the tab in the
tile that holds it or calls `addView(layout, view, KNOWN, NEAR[view])`. `NEAR`
(`app.jsx:16`) is an adjacency table — "open `traces` next to `events` and `params`" —
which is how new tabs land somewhere sensible instead of in the biggest tile.

`LAYOUTS` (`app.jsx:9-15`) are named arrangements, each just a function returning a tree;
the current layout is persisted per viewer and normalized on load.

### 2.3 The agent panel

`agent.jsx` is a complete, small agent UI worth reading end to end:

- **One tool, `eval`**: the code is wrapped in an async function body
  (`runEval`, `agent.jsx:41-67`), with a 25 s `Promise.race` timeout, a 9,000-character
  output cap, and `console.log` captured.
- **Results are formatted, not stringified**: `yaml()` (`agent.jsx:19-39`) truncates
  arrays at 64, objects at 80 keys, depth at 5, and prints `undefined` as `undefined`.
  This matters more than it looks: the model reads these results.
- **Every step is snapshotted and revertible** (`[eval, later reverted]` in the history
  replay, `agent.jsx:79`). The transcript is built from the *steps*, not from the model's
  prose.
- **Modes**: `auto`, `ask` (approve each eval), `read-only` (writes refused, by wrapping
  both the direct scope and the object it is reachable through — `agent.jsx:43-57`).
- **Markdown answers with `lab:` links**; the instructions list example links
  (`agent.jsx:83`).

### 2.4 `lab:` — a URL DSL the model writes and the app executes

`host.js:358-402` is a `switch` over a path segment with query params:

```
lab:open?file=skate/motors.js&line=120     → open a file at a line
lab:trace?id=recognizer/flipTurns          → pin a trace
lab:node?id=pop/pop                        → select a graph node
lab:trick?name=kickflip                    → perform a trick
lab:param?id=camera.fov&value=55            → set a parameter
lab:doc?id=rigid-bodies                    → open a document
lab:exp?name=flipSweep                     → run an experiment
lab:ask?q=...                              → put a question to the agent
lab:show?view=experiments                  → bring a view forward
```

`markdown.js:23-30` turns `[text](lab:…)` into `<a class="lablink" data-lab="…">`, and a
single click handler routes to `host.link()`. Unknown links produce a toast, not a
silent no-op. **This is the pattern we generalise** into `ncdu:` (§8).

### 2.5 Inline generative UI already exists in the reference

`markdown.js:37-50` renders a fenced ` ```svg ` block as a **figure**, with an optional
caption paragraph. That is exactly the "generative UI inline in the chat" idea, limited to
one content type. We keep it and add `tile`, `stat`, `query` (§8).

### 2.6 What we copy, what we change

| Reference | ncdu-agent | Why |
|---|---|---|
| dock tree `tile`/`split` + `normalize` | **copy** | good grammar, proven, small |
| layout in `localStorage` | **change**: a document per viewer `layout/<id>` with a `{self}` rule, plus a localStorage fallback | survives devices for signed-in people; see §14.1 for why the path lost its `ui/` prefix |
| `KNOWN` static list | **change**: `known ∪ saved tile ids` | the set of views is dynamic |
| `NEAR` adjacency | **copy**, extended per tile | tabs land next to relatives |
| `LAYOUTS` presets | **copy**, plus one per task | cheap onboarding |
| unknown view dropped by `normalize` | **change**: *park* it | a dropped dynamic tile is lost work; park and show "missing tile" |
| agent edits code | **change**: agent creates tile documents | our agent composes views, not source |
| `lab:` links | **copy** as `ncdu:` | same dispatch-table pattern |
| fenced `svg` figure | **copy** | keep the escape hatch for hand-drawn figures |
| `ResultTable` + `Scatter` | **copy the idea**, typed | our rows are `Entry`/`Verdict`; the chart picks fields from the spec, not by guessing |
| YAML result formatting | **copy** | the model reads it |

---

## 3. The layout model

### 3.1 Types

```ts
type Layout = Tile | Split
interface Tile  { t: 'tile';  id: string; views: ViewRef[]; active: ViewRef | null }
interface Split { t: 'split'; id: string; dir: 'row' | 'col'; kids: Layout[]; sizes: number[] }
type ViewRef = string            // 'nav' | 'agent' | … | `tile:<id>` | `report:<id>`
```

`ViewRef` is a **string**, not an object, because it must survive JSON round-trips,
`known` filtering, and layout diffing. Two namespaces:

- **static views**: `nav`, `tree`, `files`, `inspector`, `agent`, `checks`, `dupes`,
  `queries`, `docs`, `timeline`, `report`;
- **dynamic views**: `tile:<id>` — a saved `TileSpec` document at `tiles/<id>`.

Static views are the app's own instruments (they know how to render `Entry` rows, a
verdict, the treemap). Dynamic tiles are **data** — the same renderer serves the person,
the agent, and an inline card in chat.

### 3.2 The tree, drawn

```
split row [0.34, 0.66]
├── tile t1  views=[nav, queries, docs] active=nav
└── split col [0.68, 0.32]
    ├── tile t2  views=[tile:big-media, inspector, tree] active=tile:big-media
    └── tile t3  views=[agent, checks, dupes] active=agent
```

Rendering is a recursive fold: a `Split` is a flex container with a draggable gutter
between kids; a `Tile` is a tab strip plus the body of `active`. No child ever knows
about its siblings, so a tile can be moved anywhere without re-mounting (keep the key
`view` so component state survives a move).

### 3.3 Persistence, and why it is a document

```js
// app.json
"capabilities": { "db": { "rules": [
  { "path": "tiles",        "read": "view", "write": "admin" },   // actor writes only
  { "path": "layout/{self}", "read": "self", "write": "self" },    // each person, their own
  { "path": "views",        "read": "view", "write": "interact" },// saved queries
] } }
```

- The page writes `layout/<visitorId>` **directly** (the `{self}` rule), debounced
  500 ms, on drop/resize/close — never during a drag. Two constraints from slop decide
  that path: a document path is `<collection>/<doc>` (an **even** number of segments), and
  a rule's `{self}` must be the **last** segment. `ui/layout/<id>` is rejected twice over.
- A **guest** cannot write it (`{self}` is for signed-in people: the write answers
  `invalid_argument: this viewer cannot write "layout/vis_…"`), so the page falls back to
  `localStorage` and says so once. Signed in, the document wins and follows the person
  across devices.
- The layout document carries a `v` (schema version) and `at`. On load: if `v` is
  unknown, keep the tree but do not normalize destructively; show a "layout from a newer
  version" banner.
- The actor never writes a person's layout. If the agent wants to *change* the layout
  (open its tile), it calls an action that returns a **focus request** which the page
  applies to the person's own layout. The actor does not mutate another person's
  documents behind their back.

### 3.4 `normalize` with parking (the change from the reference)

```js
normalize(layout, knownSet, { park: true })
// 1. resolve each ViewRef against knownSet
// 2. unknown refs are NOT dropped: they move to `layout.parked` (deduped) and their tile
//    renders a placeholder <MissingTile id> with [open] [remove] [why?]
// 3. a tile that held only parked views stays, collapsed to one placeholder tab
// 4. everything else as in the reference: dedupe, active fix, collapse, merge, renormalize
```

Why: a `tile:<id>` is unknown for as long as its document is in flight, and permanently
if the agent created it in another store, or the document was deleted. Dropping it
silently means "my report disappeared and I cannot tell why". Parking keeps the user's
layout honest.

`parked` is written back to the layout document, so a tile that comes back (same id,
re-created) is restored into its old position on the next normalize.

### 3.5 Focus requests, tickets and the agent

```js
// page
const applyFocus = (req) => {
  // req: {view, tileId?, activate?}
  const t = tileOf(layout, req.view);
  if (t) setLayout(activate(layout, t.id, req.view));
  else setLayout(addView(layout, req.view, known(), NEAR[req.view] || []));
};
```

The agent's `ui.tile(spec)` returns `{ id, view: 'tile:'+id, focus: true }`; the *page*
does the focusing after the action returns (§7.2). That keeps the actor out of layout
mutation while still letting "make me a report" feel immediate.

---

## 4. The Tile DSL

### 4.1 Principles

1. **Data only.** A spec is JSON (or YAML, which parses to JSON). No HTML, no JS, no
   expressions beyond a tiny `{{row.field}}` template. The model cannot inject markup
   and cannot execute anything by rendering.
2. **Every block binds to a query.** A number with no `bind` is a rendering error, not a
   convenience. This is what makes the card explainable and citable.
3. **Bounded by construction.** Block count, row count, string length, points per chart:
   all capped, and the caps are validated, not hoped for.
4. **Versioned.** `v: 1`. Unknown `v` renders an upgrade card; unknown `kind` renders an
   error card naming the kind and the closest known one.
5. **Self-documenting.** Every block kind and every field has a `DocNode` (guide 01
   §5.6); the spec editor autocompletes from it, and the model's reference is generated
   from it.
6. **Composable into reports.** A report is a spec with a `sections` layout; there is no
   second format.

### 4.2 Shape

```jsonc
{
  "v": 1,
  "id": "big-media",                  // = the document id; set by the runtime, not the author
  "title": "Big media",
  "icon": "film",
  "subtitle": "files over 500 MB under ~/Videos",
  "refresh": { "on": "gen", "ttl": 30 },     // gen | manual | live
  "grid": { "cols": 12, "density": "comfortable" },
  "blocks": [
    { "kind": "stats", "span": 12, "items": [
        { "label": "Total",   "bind": { "saved": "big-media" }, "field": "sum(bytes)", "format": "bytes" },
        { "label": "Files",   "bind": { "saved": "big-media" }, "field": "count()" },
        { "label": "Broken",  "bind": { "saved": "big-media-broken" }, "field": "count()", "tone": "bad" }
    ]},
    { "kind": "table", "span": 8, "bind": { "saved": "big-media" },
      "columns": ["path", "size", "verdict"],
      "sort": { "field": "size", "dir": "desc" }, "limit": 50,
      "actions": [{ "label": "Inspect", "open": ["inspector", "{{row.path}}"] }] },
    { "kind": "bar", "span": 4, "bind": { "saved": "big-media-by-ext" },
      "map": { "label": "key", "value": "bytes" }, "limit": 8, "format": "bytes" }
  ]
}
```

### 4.3 Binding forms

| Form | Meaning | Caps |
|---|---|---|
| `{ "q": <IR> }` | an inline component IR (guide 01 §5) | spec ≤ 64 KB |
| `{ "saved": "<view-id>" }` | a saved query document `views/<id>` | — |
| `{ "rows": [...] }` | literal rows, for agent-computed aggregates | ≤ 200 rows, ≤ 32 KB |
| `{ "value": 123 }` | a literal scalar (a headline) | — |

`{q}` and `{saved}` are evaluated **server-side in one batched action** (§6.3), so a
six-block tile is one round trip and one cache hit, not six.

`field` is a tiny aggregate selector over the block's result:
`sum(bytes)`, `count()`, `max(size)`, `first(path)`, `median(size)`. It is parsed, not
`eval`'d, and unknown selectors are a validation error listing the legal ones.

### 4.4 Block kinds (v1)

| kind | Binds to | Renders | Notable fields |
|---|---|---|---|
| `stats` | N small binds | a row of headline numbers | `items[{label, bind, field, format, tone}]` |
| `stat` | 1 bind | one big number + delta vs previous gen | `format`, `delta` |
| `table` | rows | virtualized table | `columns`, `sort`, `limit`, `actions`, `verify` |
| `list` | rows | compact list (path + right-aligned size) | `label`, `value`, `secondary` |
| `tree` | dir rows | collapsible subtree with bars | `maxDepth`, `sort` |
| `bar` | keyed rows | horizontal bars | `map{label,value}`, `limit`, `format` |
| `histogram` | bucket rows | column chart | `map{from,to,count}` |
| `spark` | series rows | a line/sparkline | `map{x,y,series}` |
| `timeline` | gen rows | growth over generations | `map{gen,bytes}` |
| `treemap` | dir/file rows | squarified treemap | `map{path,value,parent}`, `maxCells` |
| `verdicts` | verdict rows | counts by verdict + reasons | `group` |
| `keyvals` | any object | label/value grid | `keys`, `format` |
| `markdown` | literal text | authored prose inside the tile | `text` (≤ 4 KB, sanitized subset) |
| `query` | 1 bind + IR | the IR, its `explain()`, and the run button | `show: ['ir','explain']` |
| `actions` | none | buttons that run a plan / ask the agent | `buttons[{label, plan\|ask\|open}]` |
| `divider` | none | spacing | — |

Every kind is a `DocNode` (summary, fields, example, caps) and lives in a **registry**,
so a fragment can add one (§9).

### 4.5 Formats and tones

`format`: `bytes`, `bytes/s`, `count`, `pct`, `ms`, `date`, `ago`, `duration`, `raw`.
`tone`: `neutral`, `good`, `warn`, `bad`, `muted`.

Formatting is a pure function `fmt(value, format, {unitScale})` shared by the UI and the
agent's YAML output, so the number the agent quotes and the number the tile shows are
produced by the same code. (In the reference this is `fmt` in `host.js`; we do the same
and test them together.)

### 4.6 Refresh semantics

| `refresh.on` | When data is fetched |
|---|---|
| `manual` | only on open and on a Run/refresh button |
| `gen` (default) | on open; again when the index generation changes; TTL floor `ttl` (s) |
| `live` | `gen` + on `db.onSnapshot` of `tiles/<id>` (the spec changed) |

Each block shows its own staleness chip (`cached 12 s`, `stale: gen 7`), because with six
blocks some will be cached and some not — the reference's single "last run" timestamp
would be a lie.

### 4.7 Validation (strict, and helpful)

```js
validateSpec(spec, registry) → { ok, spec, issues: [{path, code, message, expected, fix}] }
```

| Code | Example message |
|---|---|
| `unknown_version` | `v: 3 — this build renders v: 1; upgrade the app or re-create the tile` |
| `unknown_kind` | `blocks[2].kind = "barchart" — did you mean "bar"? known: stat, stats, table, …` |
| `missing_bind` | `blocks[1] (table) has no bind — every block needs bind: {q}|{saved}|{rows}|{value}` |
| `bad_field` | `field "summ(bytes)" — selectors: sum(·), count(), max(·), min(·), first(·), median(·)` |
| `too_many` | `12 blocks (max 8); merge with "stats" or split into two tiles` |
| `too_wide` | `blocks[0].span = 13 — grid has 12 columns` |
| `bad_template` | `actions[0].open[1] = "{{row.pth}}" — unknown field "pth" on Entry; fields: path, size, …` |

A failing block renders **in place** with its issue, and the rest of the tile renders
normally. A tile is never blank because one block is wrong — that is the difference
between a demo and a tool.

---

## 5. Rendering architecture

### 5.1 The pipeline

```
document tiles/<id>                     (what the agent wrote)
        │  db.get / onSnapshot
        ▼
  validateSpec ──► NormalizedSpec        (issues attached per block, spec untouched)
        │
        ▼
  resolveBinds ──► one actor call  q.runMany({ binds })      (batched, cached, explained)
        │
        ▼
  TileData  { blockId → { rows|value, explain, at, stale, error } }
        │
        ▼
  <Tile spec={normalized} data={data} />   pure; no fetching, no clocks, no globals
```

Four invariants:

- **`<Block>` never fetches.** Data arrives as props. This is what makes a tile
  renderable in three places (dock, dialog, inline chat card) with no forked logic.
- **`<Block>` is deterministic given `(block, data, theme)`.** No `Date.now()` in render;
  relative times are computed once in `data` (`at`, `ago`).
- **One error boundary per block**, rendering the issue with a "copy spec" button so the
  user can hand the broken part back to the agent.
- **No global singleton for the runtime.** The API runtime is per *page*, and the tile
  renderer only talks to it through `q.runMany`.

### 5.2 Why one batched call

Six blocks × one round trip = six actor turns, each bounded by the 5 s turn limit and the
60 s call timeout (guide 01 §2.3), plus six cache lookups. `q.runMany` takes the list of
binds, dedupes identical IRs, runs them in **one** turn within a byte budget, and returns
per-bind results with their `explain()` and cache state. Over budget → the tail returns
`{ error: 'budget', partial: true }`, and the UI shows "3 of 6 blocks loaded, tap to
continue".

### 5.3 Performance rules

| Rule | Reason |
|---|---|
| Tables virtualize above 100 rows | a 2,000-row tile still scrolls at 60 fps |
| Charts aggregate before plotting (`limit`, `groupBy`) | 5,000 SVG points stall a laptop; 8 bars do not |
| Treemaps cap at 2,000 cells and show "…and N more" | layout cost is superlinear in cells |
| Blocks render independently (no top-level `await`) | one slow block must not freeze a tile |
| Specs are frozen and structurally shared | re-render by identity; no deep compare |

### 5.4 The treemap and the "why is it big" affordance

The navigator view (`nav`) and a `treemap` block share one component. Clicking a cell:

```js
onPick(path) → focus({ view: 'inspector', path })       // and
             → query.bump('under', path)                // the current builder's .at(path)
```

The breadcrumb is the IR, not a separate navigation state (guide 01 §5.3). That is why
"open in a tile" works: the tile's `bind.q` can be *replaced* by the current IR in one
click, producing a reproducible tile instead of a screenshot of one.

---

## 6. Reports

A **report** is a tile whose blocks are mostly `stats` + `markdown` + `table`, plus a
`timeline`, saved under `tiles/<id>` with `"kind": "report"`. There is no second format
and no second renderer.

```js
await ui.report({
  title: 'What is eating ~/Videos',
  sections: [
    { heading: 'The headline', stats: [ {label:'Total', bind:{saved:'videos'}, field:'sum(bytes)', format:'bytes'},
                                       {label:'Broken', bind:{saved:'videos-broken'}, field:'count()', tone:'bad'} ] },
    { heading: 'Why', text: 'Three truncated captures and one unplayed import account for 61% of the bytes.' },
    { heading: 'The worst offenders', table: { saved: 'videos-broken', columns: ['path','size','verdict'], limit: 20 } },
  ],
  actions: [ { label: 'Plan a cleanup', plan: { op: 'trash', of: { saved: 'videos-broken' } } } ],
});
```

`ui.report` **compiles** sections into blocks (heading → `markdown`, stats → `stats`,
table → `table`, actions → `actions`), validates the result, writes the document, and
returns `{ id, view }`. Reports are therefore:

- **durable**: a document in the store, with `gen` and `at`, so it can be re-opened
  tomorrow and will say "this was computed on gen 7; the index is now gen 9 [refresh]".
- **linkable**: `ncdu:tile?id=…` works in chat, in notes, in a mount URL.
- **revertible**: every write is a commit; `slop` keeps history.

---

## 7. How the agent creates tiles

### 7.1 Authority

The page cannot write `tiles/*` (rule `write: admin`). So every creation goes through an
actor action, which is also where validation and rate limiting live:

```js
// actor.js
"tile.create": { requires: 'interact', run(ctx, args) {
    const r = validateSpec(args.spec, registry);          // server-side too: never trust the page
    if (!r.ok) ctx.fail('invalid_argument', r.issues[0].message);
    const id = args.id || slug(args.spec.title) + '-' + ctx.now.toString(36);
    db.doc('tiles/' + id).set({ ...args.spec, v: 1, id, by: ctx.visitor.id, at: ctx.now });
    return { id, view: 'tile:' + id, gen: currentGen() };
} },
"tile.update": { requires: 'interact', run(ctx, { id, patch }) { /* merge + re-validate */ } },
"tile.delete": { requires: 'interact', run(ctx, { id }) { /* soft delete: archive/tiles/<id> */ } },
"tile.list":   { requires: 'view',       run(ctx) { return db.collection('tiles').get().docs.map(summary); } },
```

Validation runs **twice** (page for fast feedback, actor for truth). The actor is the
only writer, so a hostile page cannot store a spec that another viewer's browser will
render.

### 7.2 The API the agent sees

```js
ui.tile(spec)                 // create + open; returns {id, view, gen}
ui.update(id, patch)          // merge, re-validate
ui.report({title, sections})  // compile → create + open
ui.open(id)                   // focus an existing tile
ui.close(id)                  // close the tab (layout only)
ui.inline(spec)               // → a marker string for the chat card (see §8.2)
ui.specDoc()                  // the block-kind reference, for building specs
```

`ui.tile` must be **cheap to call and safe to repeat**: same `spec.title` + same IR ⇒
same id (idempotent update), so an agent that runs the same eval twice does not litter
the store with twins. That is `by === ctx.visitor.id && title` → update instead of
create, and it is documented in the DocNode so the model knows.

### 7.3 System prompt additions

Append to the prompt in guide 01 §7.2:

```
You can also make views. A tile is a JSON document rendered by the app:
{ v: 1, title, blocks: [ { kind, span, bind, ... } ] }.

Rules for tiles:
- Every number must bind to a query you actually ran (bind: {q} or {saved}). A stat
  without a bind is an error and will render as an error card.
- Prefer one tile with 3-6 blocks over six tiles.
- Put the query you used for a headline in a `query` block if the person will want to
  check it.
- Use ui.tile(...) when the view will be looked at again, or is longer than a screen.
  For a single number or a small table in your answer, write a fenced block instead:
      ```stat 41.2 GB · Videos · broken = 3
      ```tile { ... }          (small specs only, <= 30 lines)
      ```query { "saved": "videos-broken" }
- Never put HTML in a tile. Never invent a block kind; call ui.specDoc() if unsure.
- After creating a tile, say what it shows and which query each number came from.
```

### 7.4 The per-creation UX

Creating a tile is a **side effect the person must be able to undo**, so the eval card in
chat shows `+ tile:big-media (6 blocks)` with `[open] [spec] [revert]`. Revert archives
the document and restores the previous version if the tile existed (the actor keeps
`tiles/<id>` history in `archive/tiles/<id>/<rev>`).

---

## 8. Inline in the chat

### 8.1 The problem

The agent's answer is markdown in a chat pane. We want *some* of it to be live: a number
that updates with the index, a tiny table, a sparkline — without the model writing HTML
and without a second rendering stack.

### 8.2 Three inline forms

| Fence | Payload | Renders |
|---|---|---|
| ` ```stat ` | one line: `value · label · note` | a compact stat chip with its `bind` from the message metadata |
| ` ```tile ` | a small spec (JSON/YAML, ≤ 30 lines) | the tile, inline, height-capped, with `open as tile ↗` |
| ` ```query ` | `{"saved":"…"}` or an IR | a 5-row preview + `explain()` line + `[open]` |
| ` ```svg ` | raw SVG | a figure (kept from the reference) |

Plus links, which need no block at all:

```
[ncdu:big media](ncdu:tile?id=big-media)
[only the broken ones](ncdu:q?saved=videos-broken)
[that path](ncdu:path?p=/home/manuel/Videos/2024-05-talk.mp4)
[check them](ncdu:check?of=big-media&checks=magic,truncated)
[why this number](ncdu:explain?block=1&tile=big-media)
[ask the agent](ncdu:ask?q=what%20would%20I%20free%20by%20deleting%20these)
```

### 8.3 Rendering an inline block

```js
// markdown.js — the only new recognizer
if (lang === 'tile' || lang === 'stat' || lang === 'query') {
  const node = tryParse(body, lang);             // JSON, else YAML
  if (!node) out.push(errorCard(`this ${lang} block does not parse`));
  else out.push(`<div class="inline-${lang}" data-inline="…"></div>`);  // hydrated by <InlineCard>
}
```

`<InlineCard>` renders the **same** `<Tile>`/`<Stat>` components with `mode: 'inline'`:

- height capped (stat: one line; tile: 320 px; query: 160 px) with a scroll inside;
- a footer: source (`saved: videos` · `gen 9` · `cached`), `[open]`, `[copy spec]`;
- validation issues render as a small red card **in the transcript**, so a broken spec is
  visible where it was written instead of vanishing into a tile the person never opened;
- the card is inert until data arrives: skeleton bars, then content. Never a layout jump.

### 8.4 Streaming

`onText` gives partial markdown. A fence in progress is rendered as a skeleton; the block
is parsed and hydrated only when its closing fence arrives. Two guards:

- the parser keeps the last unterminated fence as plain code (never a half-table);
- hydration is keyed by a hash of the block body, so a re-render of the same message
  (scroll, resize) reuses the already-fetched data.

### 8.5 Why fences and not a tool call

A `ui.tile` call is a *side effect*; a fence is *presentation*. Keeping both lets the model
choose: **fences for "look at this now", `ui.tile` for "keep this"**. The distinction is
in the prompt (§7.3) and the UI enforces it (an inline tile has no id and does not
persist).

---

## 9. Extending the renderer with fragments

The block registry mirrors guide 01's fragment system, so the same habits apply:

```js
blockKinds.define('top-paths', {
  doc: {
    summary: 'The heaviest paths under a directory, as bars',
    binds: { of: 'saved|q' },
    fields: { limit: '1..50' },
    example: { kind: 'top-paths', span: 12, bind: { saved: 'cold' }, limit: 10 },
    caps: { rows: 50 },
  },
  validate(spec) { /* field rules */ },
  render({ spec, data, fmt, ui }) { /* returns React; must be pure */ },
});

install(blockKinds.use('top-paths'));
ui.specDoc();   // now includes top-paths, and the model can use it
```

Rules:

- A fragment may **add** a kind, never redefine an existing one;
- it declares `requires` (`rows: Entry`, `rows: Verdict`, `format: bytes`);
- it must supply a `doc` with a runnable `example` — a test runs every registered
  example against the fixture (guide 01 §10), so a fragment cannot ship a lie;
- its `render` is pure: no fetching, no clocks, no globals (the linter for this is a
  test that renders with a frozen `Date`).

---

## 10. Implementation plan

These phases slot into guide 01's §8: **P4.5–P5.5 come after P4 and before P6**.

### P4.5 — The shell

`dock.jsx` (port the tree + operations + `normalize` with parking), `app.jsx` (registry,
`NEAR`, `LAYOUTS`, focus requests), layout document persistence with `{self}` rules.
Static views exist but may be placeholders.

**Done when**: you can drag a tab, split a tile, reload, and find the same layout — and a
`tile:does-not-exist` ref shows a placeholder rather than disappearing.

### P5 — The tile spec and renderer

`tilespec.js` (validate/normalize, `DocNode`s per kind), `Tile.jsx`, `Block.jsx`,
`registry.js`, and the first six kinds: `stats`, `stat`, `table`, `list`, `bar`,
`markdown`. Block error boundaries. `q.runMany` in the actor.

**Done when**: a committed example spec renders from `tiles/<id>`, with one deliberately
broken block that shows its issue while the rest renders.

### P5.5 — The rest of the kinds

`tree`, `histogram`, `spark`, `timeline`, `treemap`, `verdicts`, `keyvals`, `query`,
`actions`, `divider`. Treemap/virtualization/perf guards.

**Done when**: the "what is eating ~/Videos" report (§6) renders end to end from the
fixture, and the treemap with 2,000 cells keeps a steady 60 fps in the Chromium profile.

### P6 — Inline cards

Markdown recognizers for `stat`/`tile`/`query`; `<InlineCard>`; streaming guards; the
`ncdu:` link dispatch; "open as tile ↗".

**Done when**: `--llm fake` with `/tool eval` returning a spec and a fenced block gives a
transcript with a live card whose numbers match the dock's tile.

### P7 — Agent creation

`ui.tile`/`ui.update`/`ui.report` in the eval API; actor actions `tile.create/update/
delete/list` with server-side validation; idempotent create; revert; the prompt
additions; the eval card's `+ tile` line.

**Done when**: from a cold chat, "make me a report on big broken media" produces a tile,
the tile opens, and reverting removes it.

### P8 — Fragments and polish

`blockKinds.define`, one shipped fragment (`media` block kinds), spec editor with
autocomplete from `DocNode`, layout presets per task, keyboard shortcuts.

### P9 — Hardening

Golden specs, snapshot rendering, a11y pass (focus order, tab semantics, contrast),
bundle-size check, Playwright suite inside the slop app frame.

---

## 11. Testing

| Layer | Test | Assertion |
|---|---|---|
| dock | port of `dock.jsx` behaviour | 12 operation cases (move within tile, move across, split each edge, join, close last view, nested-split merge) all end normalized |
| dock | parking | unknown ref survives a save/load cycle and restores to its old tile when re-created |
| spec | validation | each `code` in §4.7 fires once, with the exact `expected`/`fix` text |
| renderer | purity | render with a frozen `Date` and a fixed theme twice → identical HTML |
| renderer | error isolation | a tile with one broken block renders the other five |
| data | `q.runMany` | 6 binds, 2 identical → 5 executions, 6 results, one round trip |
| formats | `fmt` | `bytes/count/pct/date` cases shared with the agent's YAML formatter |
| inline | fences | partial/complete/failing fences render skeleton/card/error; no layout jump |
| inline | links | every `ncdu:` target resolves; an unknown one toasts (like the reference) |
| agent | creation | idempotent re-create updates instead of duplicating; revert archives |
| fragments | examples | every registered block kind's `example` renders against the fixture |
| ui | Playwright | the app lives in a frame on the sandbox origin (`page.frames()`), so query the frame, not the page |

Golden specs to commit: `test/golden/tiles/{big-media,broken-videos,growth,cold}.json`.

---

## 12. Risks

| Risk | Why | Mitigation |
|---|---|---|
| Model writes specs that "work" but mislead | a stat with a plausible literal | `bind` is mandatory; the UI shows the source on every card; a lint test rejects literal-only tiles in the example set |
| Tile spam | an agent that makes a tile per question | idempotent create by title; `tile.list` in the prompt context; blocks cap 8 |
| Layout loss | a dynamic view dropped by `normalize` | parking (§3.4) |
| Silent breakage after a schema change | old specs on new code | `v`, per-block validation, error cards that name the fix |
| Rendering untrusted text | the model writes paths with `<` in them | escape everything; `markdown` block is a sanitized subset, no raw HTML |
| Six-block tiles slow | round trips + charts | `q.runMany`, aggregation caps, per-block staleness |
| Two writers of a layout | agent + person | agent returns focus requests; only the person's page writes `layout/{self}` |

---

## 13. References

### 13.1 The reference implementation (paths inside the zip)

Source: `/home/manuel/Downloads/form-skate-workbench-full.zip` (5,659,421 bytes). The
archive is **not** vendored into this repository and nothing outside this ticket repo is
modified; the paths below are paths *inside the archive*, with line numbers as read at
extraction time. Provenance and the full file inventory are recorded in
`sources/01-form-skate-workbench-provenance.md`.

| Path | What to take |
|---|---|
| `app/ui/dock.jsx:6-9` | the `tile`/`split` constructors, ids |
| `app/ui/dock.jsx:10-19` | `walk`, `tilesOf`, `tileOf`, `openViews` |
| `app/ui/dock.jsx:20-44` | `normalize` — read it twice |
| `app/ui/dock.jsx:45-78` | `moveView`, `splitWith`, `closeView`, `activate`, `addView` |
| `app/ui/app.jsx:8-16` | `LAYOUTS`, `KNOWN`, `NEAR` |
| `app/ui/app.jsx:39-49` | focus-request handling (open-or-activate) |
| `app/ui/app.jsx:57-73` | the view descriptor list and badges |
| `app/ui/agent.jsx:19-39` | `yaml()` result formatting |
| `app/ui/agent.jsx:41-67` | `runEval`: timeout, output cap, read-only wrapping |
| `app/ui/agent.jsx:69-90` | the instructions and the `[context]` block |
| `app/markdown.js:23-30` | `lab:` link recognition |
| `app/markdown.js:37-50` | fenced `svg` figure with caption |
| `app/host.js:358-402` | the link dispatch table |
| `app/ui/panels.jsx:333-375` | `ResultTable`, `meanBy`, `Scatter` |
| `content/docs/00-workbench-tour.md` | how the user is taught the tiles |

### 13.2 From guide 01 (must be in place before this one)

- §5 components, IR, `doc()` protocol, params, fragments, proxies;
- §7 the agent: `claude.use('agent')`, tools fixed at `open`, routed to the in-flight
  message;
- §2.3 limits: 5 s turns, 60 s call timeout, 16 k tool-result cap.

### 13.3 Slop help pages

```
slop help capability-db      pkg/doc/topics/21-capability-db.md    (rules, {self}, onSnapshot)
slop help capability-agent   pkg/doc/topics/31-capability-agent.md (tools, limits)
slop help capability-slop    pkg/doc/topics/24-capability-slop.md  (actor calls from a page)
slop help building-apps      pkg/doc/topics/10-building-apps.md    ({self} pattern, caching)
slop help app-manifest       pkg/doc/topics/11-app-manifest.md     (db rules syntax)
```

---

## 14. What building it changed in this design

Three claims in this guide were wrong or incomplete once the app ran against a real slop
server. Each is recorded here with its evidence, because the next person will hit them.

### 14.1 A per-person document is `layout/{self}`, not `ui/layout/{self}`

Two independent rules combine:

- **document paths have an even number of segments** — `ui/layout/<id>` (3) is rejected with
  `invalid_argument: … has 3 segments: a document path has an even number`;
- **a db rule's `{self}` must be the last segment** — `ui/layouts/{self}/main` (4 segments,
  even) is rejected with `{self} must be the last segment`.

So the only shape that satisfies both is `<collection>/{self}`, and the app uses
`layout/{self}`. In `app.json`:

```json
{ "path": "layout/{self}", "read": "self", "write": "self" }
```

### 14.2 A guest cannot write a `{self}` document

As a guest, `db.doc('layout/vis_…').set({…})` answers
`invalid_argument: this viewer cannot write "layout/vis_…"` — the rule is satisfied only
by a signed-in person's own path. The implementation therefore writes the document when it
can and **falls back to `localStorage`** when it cannot (once, with one toast). A signed-in
person gets the cross-device layout; a guest gets a per-browser one. Do not "fix" this by
relaxing the rule to `write: interact`: that would let anyone rewrite anyone's layout.

### 14.3 `slop.visitor()` is not the way to get the id

`(await claude.use('slop')).visitor()` returned `{}` in this runtime. The id, name, guest
flag and level all come from `(await claude.use('user')).me()`. Use `me()` and cache the
result for the page's lifetime.

### 14.4 Two smaller ones

- **A cached query still needs `explain`.** The first implementation returned
  `explain` only on a cache miss, so every UI line that read `r.explain.matched` broke on
  the second call. On a hit the actor now recomputes `explain` (one `count(*)`) — cheap,
  and it keeps the "every number has evidence" rule true on cached rows too.
- **A `count()` stat must not default to `bytes`.** The renderer now picks the default
  format from the selector (`count()`/`distinct()` → `count`, everything else → `bytes`),
  otherwise "17 files" renders as "17 B".

---

## Appendix A — a complete tile spec (golden)

```json
{
  "v": 1,
  "id": "broken-videos",
  "title": "Broken videos",
  "icon": "film",
  "subtitle": "truncated containers over 1 GB in ~/Videos",
  "refresh": { "on": "gen", "ttl": 30 },
  "grid": { "cols": 12, "density": "comfortable" },
  "blocks": [
    { "kind": "stats", "span": 12, "items": [
      { "label": "Candidates", "bind": { "saved": "videos-big" }, "field": "count()" },
      { "label": "Wasted",     "bind": { "saved": "videos-broken" }, "field": "sum(size)", "format": "bytes", "tone": "bad" },
      { "label": "Checked",    "bind": { "saved": "videos-broken" }, "field": "count()", "tone": "muted" }
    ] },
    { "kind": "table", "span": 7, "bind": { "saved": "videos-broken" },
      "columns": ["path", "size", "verdict", "mtime"],
      "sort": { "field": "size", "dir": "desc" }, "limit": 50,
      "actions": [ { "label": "Inspect", "open": ["inspector", "{{row.path}}"] } ] },
    { "kind": "spark", "span": 5, "bind": { "saved": "topics-over-time" },
      "map": { "x": "gen", "y": "bytes" }, "format": "bytes" },
    { "kind": "markdown", "span": 12,
      "text": "A container with no `moov` atom cannot be repaired by a player. Two of these are re-downloads of the same talk." },
    { "kind": "actions", "span": 12, "buttons": [
      { "label": "Plan a cleanup", "plan": { "op": "trash", "of": { "saved": "videos-broken" } } },
      { "label": "Ask why", "ask": "Why are these three the only truncated ones?" }
    ] }
  ]
}
```

## Appendix B — the two creation paths, side by side

```js
// 1. the agent, in eval:  "keep this view"
const { id, view } = await ui.tile({
  v: 1, title: 'Growth by top folder',
  blocks: [{ kind: 'bar', span: 12, bind: { q: { op: 'groupBy', of: { op: 'tree', path: '/home/manuel' }, key: 'parent' } },
             map: { label: 'key', value: 'bytes' }, limit: 10, format: 'bytes' }],
});
// → + tile:growth-by-top-folder (1 block)   [open] [spec] [revert]

// 2. the agent, in its answer:  "look at this now"
//    (markdown the chat renders inline; nothing is saved)
```
```stat 41.2 GB · Videos · 3 broken containers
```

## Appendix C — glossary of the UI terms

| Term | Meaning |
|---|---|
| **dock** | the recursive `tile`/`split` tree that fills the app body |
| **tile** | one tabbed panel; holds `views`, one `active` |
| **split** | two or more kids with draggable gutters and normalized `sizes` |
| **view ref** | a string id: a static view (`nav`, `agent`, …) or `tile:<id>` |
| **dynamic view** | a `tile:<id>` backed by a `tiles/<id>` document |
| **spec** | the JSON a tile is; versioned, validated, bounded |
| **block** | one unit in a spec: `stats`, `table`, `bar`, … |
| **bind** | the query (or saved view, rows, literal) a block renders |
| **inline card** | a spec rendered inside the chat, not saved, height-capped |
| **parked** | a view ref whose document is missing; kept, not dropped |
| **report** | a tile built by `ui.report` from sections; durable and linkable |
| **focus request** | how something asks the app to bring a view forward |
