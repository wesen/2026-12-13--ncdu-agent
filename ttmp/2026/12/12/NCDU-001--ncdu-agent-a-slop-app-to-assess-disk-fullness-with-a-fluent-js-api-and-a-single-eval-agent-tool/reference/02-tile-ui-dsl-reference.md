---
Title: 'Tile & UI DSL reference: spec schema, block kinds, bindings, ncdu: links, inline fences'
Ticket: NCDU-001
Status: active
Topics:
    - ui
    - js-api
    - agent
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Normative reference for the generated-UI surface: the layout tree, the versioned TileSpec, every block kind with its fields and caps, binding forms, field/aggregate selectors, format and tone vocabularies, actions, the ncdu: link grammar, inline chat fences, and the DocNode contract for block kinds."
LastUpdated: 2026-12-12T16:35:00-05:00
WhatFor: "Implementing the validator, the renderer registry and the agent's spec reference; and reviewing specs by hand."
WhenToUse: "Whenever writing or validating a tile spec, adding a block kind, or debugging a card."
---

# Tile & UI DSL reference

Normative. Where this document and an implementation disagree, the implementation is
wrong until this document is updated deliberately.

Two vocabularies are used throughout:

- **spec** — the JSON a tile is. Stored as a document; versioned; validated.
- **bind** — the query (or saved view, rows, literal) a block renders.

The data a bind produces comes from the query API in
`reference/01-js-api-reference-…md` (`Entry`, `DirRow`, `Verdict`, grouped rows).

---

## 1. Layout

```ts
type Layout  = Tile | Split
interface Tile  { t:'tile';  id:string; views:string[]; active:string|null }
interface Split { t:'split'; id:string; dir:'row'|'col'; kids:Layout[]; sizes:number[] }
```

Invariants, enforced by `normalize()`:

1. every `views[i]` is unique across the whole tree;
2. `active ∈ views` (else `views[0]`, else `null`);
3. no tile has zero views, except the one being kept alive during a move;
4. no split has fewer than two kids (a one-kid split collapses);
5. nested splits in the same `dir` merge, `sizes` multiplied;
6. `sizes` sum to 1, each `> 0`;
7. a view ref with no document is **parked**, not dropped.

| Operation | Effect |
|---|---|
| `moveView(l, view, tileId, index)` | move a tab within/across tiles |
| `splitWith(l, view, tileId, side)` | drag a tab onto an edge → new split |
| `closeView(l, view)` | close a tab |
| `activate(l, tileId, view)` | select a tab |
| `addView(l, view, nearViews)` | open a view next to its neighbours |
| `normalize(l, known, {park})` | restore invariants; park unknowns |

View refs:

| Namespace | Examples | Backed by |
|---|---|---|
| static | `nav`, `tree`, `files`, `inspector`, `agent`, `checks`, `dupes`, `queries`, `docs`, `timeline` | app code |
| dynamic | `tile:<id>` | document `tiles/<id>` |

Layout document: `layout/<visitorId>`, `{ v, at, root, parked[] }`, read/write rule
`{self}`. (Not `ui/layout/<id>`: document paths are `<collection>/<doc>` — an even number
of segments — and a rule's `{self}` must be the last segment. Guests cannot write it; the
page falls back to localStorage.)

---

## 2. TileSpec

```jsonc
{
  "v": 1,
  "id": "auto",                       // assigned by the runtime
  "title": "Big media",               // ≤ 80 chars, required
  "icon": "film",                     // from a fixed set
  "subtitle": "…",                    // ≤ 140 chars
  "kind": "tile",                     // 'tile' | 'report'
  "refresh": { "on": "gen", "ttl": 30 },
  "grid": { "cols": 12, "density": "comfortable" },
  "blocks": [ /* ≤ 8, required, non-empty */ ],
  "by": "usr_…", "at": 1765…          // runtime metadata
}
```

| Field | Type | Default | Caps |
|---|---|---|---|
| `v` | integer | — | must be `1` |
| `title` | string | required | 1–80 chars, no newlines |
| `icon` | enum | `"chart"` | `chart, film, folder, disk, shield, clock, list, alert, spark` |
| `subtitle` | string | `""` | ≤ 140 |
| `kind` | enum | `"tile"` | `tile`, `report` |
| `refresh.on` | enum | `"gen"` | `manual`, `gen`, `live` |
| `refresh.ttl` | integer s | `30` | 0–3600 |
| `grid.cols` | integer | `12` | fixed at 12 in v1 |
| `grid.density` | enum | `"comfortable"` | `compact`, `comfortable` |
| `blocks` | array | required | 1–8 |

Spec size cap: 64 KB serialized. Exceeding it is `too_large`, not a truncation.

---

## 3. Blocks

Common fields on every block:

| Field | Type | Meaning |
|---|---|---|
| `kind` | enum | required |
| `span` | integer 1–12 | grid width, default 12 |
| `title` | string | optional heading inside the block |
| `note` | string | one line under the heading, ≤ 200 chars |
| `bind` | object | required except `markdown`, `actions`, `divider` |
| `format` | enum | default per kind (`bytes` for sizes) |
| `empty` | string | message when the result is empty |
| `when` | object | `{ "field": "…", "op": "gt", "value": 0 }` — hide when false |
| `doc` | string | authored DocNode override (merged over the derived one) |

### 3.1 `stats`

```json
{ "kind": "stats", "span": 12, "items": [
  { "label": "Total", "bind": { "saved": "videos" }, "field": "sum(bytes)", "format": "bytes" },
  { "label": "Broken", "bind": { "saved": "videos-broken" }, "field": "count()", "tone": "bad" }
] }
```

| Field | Notes |
|---|---|
| `items` | 1–6 |
| `items[].label` | ≤ 24 chars |
| `items[].bind` | any bind form |
| `items[].field` | aggregate selector (§5) |
| `items[].format`, `tone` | §6 |
| `items[].href` | optional `ncdu:` link |

### 3.2 `stat`

One number, large, with an optional delta versus the previous generation.

```json
{ "kind":"stat", "span":3, "label":"Freed last week", "bind":{"saved":"trash"},
  "field":"sum(alloc)", "format":"bytes", "delta":{"vs":"gen-1","format":"pct"} }
```

### 3.3 `table`

```json
{ "kind":"table", "span":7, "bind":{"saved":"videos-broken"},
  "columns":["path","size","verdict","mtime"], "sort":{"field":"size","dir":"desc"},
  "limit":50, "verify":{"checks":["magic","truncated"]},
  "actions":[{"label":"Inspect","open":["inspector","{{row.path}}"]}] }
```

| Field | Notes |
|---|---|
| `columns` | 1–8, must exist on the row type |
| `sort` | one `{field,dir}`; `dir ∈ asc|desc` |
| `limit` | 1–2000; virtualized above 100 |
| `verify` | lazily annotates rows with verdicts (cost class per check) |
| `actions` | 0–4; each `{label, open|plan|ask}` |
| `rowHref` | optional `ncdu:` template per row |

### 3.4 `list`

Compact rows: `label` field left, `value` right, optional `secondary` under the label.

```json
{ "kind":"list", "span":4, "bind":{"saved":"cold"}, "label":"path", "value":"size",
  "secondary":"ago(mtime)", "limit":20 }
```

### 3.5 `tree`

```json
{ "kind":"tree", "span":6, "bind":{"q":{"op":"dirs","path":"/home/manuel"}},
  "maxDepth":3, "sort":"bytes", "label":"path", "value":"bytes" }
```

### 3.6 `bar`

```json
{ "kind":"bar", "span":4, "bind":{"saved":"big-media-by-ext"},
  "map":{"label":"key","value":"bytes"}, "limit":8, "format":"bytes", "showValue":true }
```

### 3.7 `histogram`

```json
{ "kind":"histogram", "span":6, "bind":{"q":{"op":"histogram","field":"size","buckets":24}},
  "map":{"from":"from","to":"to","count":"count","bytes":"bytes"}, "format":"count" }
```

### 3.8 `spark`

```json
{ "kind":"spark", "span":5, "bind":{"saved":"topics-over-time"},
  "map":{"x":"gen","y":"bytes","series":"topic"}, "format":"bytes", "maxPoints":200 }
```

### 3.9 `timeline`

```json
{ "kind":"timeline", "span":12, "bind":{"saved":"gens"},
  "map":{"gen":"gen","bytes":"bytes"}, "annotate":{"at":"at","label":"note"} }
```

### 3.10 `treemap`

```json
{ "kind":"treemap", "span":6, "bind":{"q":{"op":"dirs","path":"/home/manuel","depth":2}},
  "map":{"path":"path","value":"bytes","parent":"parent"}, "maxCells":2000,
  "format":"bytes", "onPick":"ncdu:path?p={{row.path}}" }
```

### 3.11 `verdicts`

```json
{ "kind":"verdicts", "span":4, "bind":{"saved":"videos-verified"}, "group":"verdict",
  "map":{"label":"verdict","value":"bytes","count":"files"} }
```

### 3.12 `keyvals`

```json
{ "kind":"keyvals", "span":4, "bind":{"saved":"scan-status"},
  "keys":["provider","gen","walked","estFiles","err","ms"], "format":"auto" }
```

### 3.13 `markdown`

```json
{ "kind":"markdown", "span":12, "text":"A container with no `moov` atom cannot be repaired." }
```

Sanitized subset: paragraphs, emphasis, inline code, code fences, lists, links (only
`ncdu:` and `https:`), tables, `$math$`. **No raw HTML.** ≤ 4 KB.

### 3.14 `query`

Shows the query itself — the evidence block.

```json
{ "kind":"query", "span":12, "bind":{"saved":"videos-broken"}, "show":["ir","explain","sql"] }
```

Renders: the IR (`toIR()`, collapsible), `explain()` numbers (rows/scanned/bytes/cache),
optionally the SQL plan. This is the block that makes a report auditable.

### 3.15 `actions`

```json
{ "kind":"actions", "span":12, "buttons":[
  { "label":"Plan a cleanup", "plan":{"op":"trash","of":{"saved":"videos-broken"}}, "confirm":true },
  { "label":"Ask why", "ask":"Why are these three the only truncated ones?" },
  { "label":"Open the folder", "open":["inspector","/home/manuel/Videos"] }
] }
```

| Field | Notes |
|---|---|
| `buttons` | 1–4 |
| `confirm` | the plan goes through `ui.approve` |
| a plan button never applies on its own | it always mints a plan first |

### 3.16 `divider`

`{ "kind":"divider", "span":12 }` — vertical spacing only.

---

## 4. Binding forms

| Form | Shape | Evaluated | Caps |
|---|---|---|---|
| query | `{ "q": <IR> }` | server, batched via `q.runMany` | spec ≤ 64 KB |
| saved | `{ "saved": "<view-id>" }` | server, from `views/<id>` | — |
| rows | `{ "rows": [ … ] }` | as given | ≤ 200 rows, ≤ 32 KB |
| value | `{ "value": 123 }` | as given | scalar |

Rules:

- A bind resolves to a **result set** (rows) or a **scalar**; a `stats`/`stat` needs a
  scalar, every other kind needs rows. Mismatch is `bad_bind_shape`.
- `rows` and `value` binds are for agent-computed aggregates. A tile made **only** of
  literal binds is flagged `literal_only` (warn, not error) so the UI can show
  "no query behind this number".
- Identical binds in one spec are deduped before the call.

---

## 5. Field and aggregate selectors

`field` is a parsed selector, never `eval`'d:

| Selector | Meaning |
|---|---|
| `count()` | number of rows |
| `sum(field)` | sum of a numeric field |
| `max(field)` / `min(field)` | extremes |
| `first(field)` | first row's field |
| `median(field)` | 50th percentile (server-side) |
| `distinct(field)` | distinct count |
| `path` (bare) | first row's field, sugar for `first(path)` |

Unknown field → `bad_field` listing the row type's fields.

`map` (used by chart kinds) maps *roles* to *fields*:

| Role | Kinds |
|---|---|
| `label`, `value`, `secondary` | `list`, `bar` |
| `path`, `parent`, `value` | `treemap`, `tree` |
| `from`, `to`, `count`, `bytes` | `histogram` |
| `x`, `y`, `series` | `spark` |
| `gen`, `bytes`, `at`, `note` | `timeline` |
| `label`, `value`, `count` | `verdicts` |

---

## 6. Formats and tones

`format`: `bytes` · `count` · `pct` · `ms` · `date` · `ago` · `duration` · `ratio` ·
`raw` · `auto`.

`tone`: `neutral` · `good` · `warn` · `bad` · `muted`.

Formatting is one shared pure function used by the renderer **and** the agent's YAML
result formatter, so a quoted number and a rendered number cannot disagree.

---

## 7. Validation codes

| Code | Severity | Message skeleton |
|---|---|---|
| `unknown_version` | error | `v: N — this build renders v: 1` |
| `too_large` | error | `spec is 78 KB (max 64 KB)` |
| `missing_title` / `bad_title` | error | `title is required (1–80 chars, one line)` |
| `no_blocks` / `too_many` | error | `0 blocks` / `9 blocks (max 8)` |
| `unknown_kind` | error | `kind "barchart" — did you mean "bar"? known: …` |
| `missing_bind` | error | `blocks[1] (table) has no bind` |
| `bad_bind_shape` | error | `stats needs a scalar bind; {saved:"videos"} returns rows` |
| `bad_field` | error | `field "summ(bytes)"` + legal selectors |
| `bad_column` | error | `columns[2] = "pth"` + row fields |
| `bad_map` | error | `map.value "byte" — row has: key, bytes, files` |
| `too_wide` | error | `span 13 (grid 12)` |
| `too_many_rows` | error | `rows 400 (max 200)` |
| `bad_template` | error | `{{row.pth}} — unknown field` |
| `literal_only` | warn | `every block is a literal; no query behind these numbers` |
| `unverified` | warn | `table of verdicts without verify — verdict column will be empty` |

Each issue carries `path` (JSON pointer), `expected`, and `fix` (a sentence the UI shows
and the model reads).

---

## 8. `ncdu:` links

Grammar: `ncdu:<verb>?<query>`; values are URL-encoded; templates may use `{{row.field}}`
inside a block action.

| Link | Effect |
|---|---|
| `ncdu:tile?id=<id>` | open the tile (docked) |
| `ncdu:tile?spec=<base64>` | open an ephemeral tile from a spec |
| `ncdu:q?saved=<id>` | run a saved query and show it in `files` |
| `ncdu:q?ir=<base64>` | run an inline IR |
| `ncdu:path?p=<path>` | select a path in `inspector` |
| `ncdu:under?p=<path>` | push `.at(path)` onto the current builder |
| `ncdu:check?of=<id>&checks=a,b` | run checks, show `checks` |
| `ncdu:plan?op=trash&of=<id>` | open the plan sheet |
| `ncdu:explain?tile=<id>&block=<n>` | show that block's IR + `explain()` |
| `ncdu:ask?q=<text>` | put a question to the agent |
| `ncdu:view?v=<viewref>` | bring a view forward |
| `ncdu:layout?id=<preset>` | apply a layout preset |

Unknown verb → toast naming it (never a silent no-op). Every link is safe to click: none
of them writes without a plan.

---

## 9. Inline chat fences

| Fence | Body | Card |
|---|---|---|
| ` ```stat ` | `41.2 GB · Videos · 3 broken` → `value · label · note` | one-line chip, source on hover |
| ` ```tile ` | a spec ≤ 30 lines | height-capped tile, `open as tile ↗` |
| ` ```query ` | `{"saved":"…"}` or an IR | 5-row preview + `explain()` line + `[open]` |
| ` ```svg ` | SVG source | figure with optional `Figure N.k` caption |

Rules:

- an inline tile has **no id** and is never saved; `open as tile` calls `ui.tile`;
- parse errors render a red card in the transcript with the issue and the failing line;
- a fence still streaming renders a skeleton, never a half-rendered table;
- hydration is keyed by a hash of the body, so re-renders reuse fetched data;
- inline cards obey the same caps as tiles (blocks, rows, points).

---

## 10. The DocNode contract for specs

`ui.specDoc()` returns one `DocNode` shaped as a reference:

```
tile spec v1
  title, icon, subtitle, refresh{on,ttl}, grid{cols,density}, blocks[1..8]
  blocks: stat stats table list tree bar histogram spark timeline treemap
          verdicts keyvals markdown query actions divider
  binds: {q} {saved} {rows≤200} {value}
  selectors: count() sum(f) max(f) min(f) first(f) median(f) distinct(f)
  formats: bytes count pct ms date ago duration ratio raw auto
  tones: neutral good warn bad muted
  example:
    {"v":1,"title":"Big media","blocks":[{"kind":"stats","span":12,"items":[…]}]
```

Each block kind's own `DocNode` adds: `binds`, `fields`, `caps`, `example`, `seeAlso`.
Rules:

- the reference is **generated** from the registry, never hand-maintained;
- every example must validate and render in a test;
- `ui.specDoc()` is what the model calls when unsure, and is also the spec editor's
  autocomplete source (one source of truth, guide 01 §5.6).

---

## 11. Extension (fragments)

```js
blockKinds.define('top-paths', {
  doc:    { summary:'…', binds:{of:'saved|q'}, fields:{limit:'1..50'}, example:{…}, caps:{rows:50} },
  requires: ['rows:Entry'],
  validate(spec) { … },
  render({ spec, data, fmt, ui }) { … },   // pure
});
```

| Rule | Reason |
|---|---|
| add only, never redefine | renderer identity stays stable across versions |
| must declare `requires` | a missing requirement renders `unavailable`, not a crash |
| must ship a runnable `example` | tested against the fixture |
| `render` is pure | no fetching, no clocks, no globals; tested with a frozen `Date` |
| doc is mandatory | the model only learns a kind through its doc |

Registered kinds appear in `ui.specDoc()` and in the spec editor under their fragment's
heading.
