---
Title: 'JS API reference: the ncdu-agent grammar (components, fragments, doc(), IR, mutations)'
Ticket: NCDU-001
Status: active
Topics:
    - js-api
    - disk-usage
    - slop
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The surface an intern implements and the model reads: component kinds, every verb, the pure/each lambda brands, params, the DocNode protocol, fragments, proxy error classes, cost/caching rules and mutation plans."
LastUpdated: 2026-12-12T15:45:00-05:00
WhatFor: "Single source of truth for the API surface while implementing P3–P7; also the source for the generated agent reference."
WhenToUse: "When adding a verb, writing docs, writing the agent prompt, or debugging an eval."
---

# JS API reference

The API is a **fluent builder over a small grammar**. Every call returns a new immutable
component. Components build an IR (a DAG); terminals run it. A small number of direct
calls exist for runtime probing, and mutations exist only as plans.

Conventions in this document:

- `pure(fn)` — build-time lambda (serialized into the IR).
- `each(fn)` — runtime lambda (runs per row).
- `q` — any component. `f` — a file entry. `d` — a directory row. `v` — a verdict.
- Sizes are integers in **bytes** unless a parameter says otherwise.

---

## 1. Types

```ts
interface Entry {
  path: string; name: string; parent: string; ext: string;
  kind: Kind;                 // 'png'|'jpeg'|'mp4'|'zip'|'gzip'|'text'|'elf'|'sqlite'|…
  size: number;               // apparent (st_size)
  alloc: number;              // allocated (st_blocks*512)
  mtime: number;              // unix seconds
  mode: number; dev: number; ino: number; nlink: number;
  linkKey: string | null;     // "dev:ino" when nlink>1
  err: string | null;         // 'EACCES' | 'ELOOP' | …
  gen: number;
}

interface DirRow {
  path: string; parent: string; depth: number;
  bytes: number; alloc: number;
  nfiles: number; ndirs: number;
  dupBytes: number;
  scanned: 0 | 1 | 2;         // not walked | walked | partial
  err: string | null;
  dominantKind?: Kind;        // precomputed for focus filters
}

interface Verdict {
  path: string;
  verdict: 'ok' | 'suspicious' | 'broken' | 'unknown';
  checks: Check[];            // { id, ok, reason?, cost }
  bytesRead: number; costMs: number;
  confidence: 'low' | 'medium' | 'high';
}

interface DocNode {
  summary: string;
  details: string;                              // markdown
  params: ParamSchema;
  returns: string;
  examples: string[];
  tags: string[];
  seeAlso: string[];
  highlights: { path: string; note: string }[];  // pointers into the IR
  completions: { prefix: string; insert: string; doc: string }[];
  cost?: { rows: number; bytes: number; cache: 'hit' | 'miss' | 'stale' };
  toMarkdown(): string;
  toPrompt(): string;                            // compact, for the model
}

interface ParamSchema {
  [name: string]: {
    type: 'range' | 'select' | 'text' | 'bool' | 'number';
    default: unknown;
    min?: number; max?: number; step?: number;
    options?: string[];
    unit?: string;
    doc?: string;
  };
}
```

---

## 2. Building a component

### 2.1 Sources

| Call | Returns | Notes |
|---|---|---|
| `tree(path)` | `DirComponent` | a directory and everything under it (index only, no reads) |
| `dirs(path)` | `DirComponent` | directories only, at `depth >= 1` |
| `files()` | `FileComponent` | all files in the current gen |
| `globs(...patterns)` | `FileComponent` | `*`, `**`, `{a,b}`; cheap prefix optimization |
| `query(sql)` | either | read-only SQL escape hatch; `explain()` shows the statement |
| `fx` (direct namespace) | — | `stat`, `read`, `hash`, `list`, `dir` (§4) |

### 2.2 Filters (compose by intersection)

| Call | Meaning |
|---|---|
| `.where(pure(f => …))` | arbitrary predicate; `f` is an `Entry` (or `DirRow` on dir components) |
| `.bigger('500MB' \| n)` | `size >= n` |
| `.older('90d' \| secs)` / `.newer(...)` | `mtime` comparison against the scan's clock |
| `.ext('mp4', 'mkv')` | extension membership, case-insensitive |
| `.under(path)` / `.at(path)` | restrict to a subtree / a single path |
| `.not(pred)` | negation of a predicate |
| `.dupes({ by: 'size'\|'digest', minSize, minCount })` | candidate groups (free) |
| `.atDepth(pure((d, cfg) => …))` | dir components only |

### 2.3 Folds

| Call | Returns |
|---|---|
| `.groupBy(key \| pure(f => string))` | rows `{ key, bytes, alloc, files }` |
| `.sum('bytes')` | rows `{ key?, total }` |
| `.count()` | rows `{ key?, count }` |
| `.histogram(field, buckets)` | rows `{ from, to, count, bytes }` |

### 2.4 Projection, order, limit

| Call | Notes |
|---|---|
| `.select('path', 'size', 'verdict')` | projection; unknown field is a proxy error |
| `.map(each(f => …))` | runtime transform; result must be JSON-serializable |
| `.orderBy(field, 'asc'\|'desc')` | field must exist on the row type |
| `.top(n)` / `.limit(n)` / `.sample(n, seed)` | bounded by construction; `withTotal` reports the pre-limit count |

### 2.5 Validation

| Call | Cost class | Notes |
|---|---|---|
| `.probe(checks)` | per check | annotates; does not filter |
| `.verify({ checks, budgetMB })` | declared | refuses to exceed `budgetMB` of reads; marks the rest `unknown` |
| `.magic()` | `cheap` | 4 KiB sniff; sugar for `probe(['magic'])` |
| `.truncated()` | `cheap`–`medium` | header + tail checks |
| `.hash({ algo, maxBytes, resume })` | `expensive` | xxh3-128 default; resumable across evals |
| `.dupes({ by: 'digest' })` | `expensive` | second pass after a `by: 'size'` filter |

### 2.6 Terminals

| Call | Returns |
|---|---|
| `.run({ withTotal? })` | `{ rows, total, cached, ms }` |
| `.first()` | the first row or `null` |
| `.explain()` | `{ rows, scanned, bytes, cache, estMs, plan[] }` |
| `.plan(op, { expect })` | `{ token, op, doc(), apply(), preview }` |
| `.toIR()` | the DAG, serializable |
| `.doc()` / `.doc({})` / `.doc(fn)` | `DocNode` / component / component |
| `.param(name, spec)` / `.params()` / `.bind({})` | parameter declaration / schema+values / new component |
| `.fragment(name)` / `.help()` | extension / `doc().toMarkdown()` |

---

## 3. Parameters

```js
const q = files()
  .param('minMB', { type: 'range', min: 1, max: 50_000, default: 500, unit: 'MB', doc: 'minimum file size' })
  .param('older', { type: 'select', options: ['any', '30d', '90d', '1y'], default: 'any' })
  .where(pure((f, cfg) => f.size >= cfg.minMB * 1e6))
  .where(pure((f, cfg) => cfg.older === 'any' || f.mtime < ago(cfg.older)));
```

Rules:

- `cfg` inside `pure` is the **resolved** params object: declared defaults, overridden by `.bind()`.
- `.params()` returns `{ schema, values, component }`; the UI renders `schema` and nothing else.
- `.bind({...})` returns a new component; the IR (and therefore the cache key) changes.
- A param referenced by a pure lambda but never declared is a **build-time error**
  (`UnknownParam`, with the declared names as suggestions).

---

## 4. Direct calls (`fx`)

For runtime probing inside `eval`. Each is bounded; each is uncached; each reports bytes
read in `effects`.

| Call | Returns | Bound |
|---|---|---|
| `fx.stat(path)` | `Entry` | 0 reads |
| `fx.dir(path)` | `DirRow` | 0 reads |
| `fx.list(path, { withSizes })` | `Entry[]` | 0 reads (index) |
| `fx.read(path, { range: [a,b] })` | `{ bytes: Uint8Array, truncated }` | ≤ 1 MiB per call |
| `fx.text(path, { max })` | `{ text, truncated }` | ≤ 256 KiB |
| `fx.sniff(path)` | `{ kind, extOk, header }` | ≤ 4 KiB |
| `fx.hash(path, algo)` | `{ digest, bytesRead }` | whole file; requires `plan`-like confirmation above `maxBytes` |
| `fx.scan({ root, provider, spec })` | `{ gen }` | starts a scan; returns immediately |
| `fx.scanStatus({ gen })` | `{ state, walked, estFiles, ms }` | 0 reads |
| `fx.findings({ path })` | `Verdict \| null` | cached |
| `fx.plan(op, { of, expect })` | `Plan` | see §6 |

`fx` is a proxy too: `fx.delete` → `Destructive: deletes are plans, not calls: await fx.plan('trash', {of})`.

---

## 5. `doc()`: the protocol

### 5.1 Derived docs

`q.doc()` always works. It is computed from the IR:

```js
await files().where(pure(f => f.size > MB(500))).limit(10).doc();
// {
//   summary: "files() · size>500MB · limit 10",
//   params: {},
//   returns: "Entry[10]",
//   cost: { rows: 10, bytes: 0, cache: 'unknown' },
//   completions: [{prefix:"groupBy",...},{prefix:"orderBy",...},{prefix:"explain",...}],
//   highlights: [...], examples: [...]
// }
```

### 5.2 Authored docs

```js
const stale = files()
  .where(pure(f => f.mtime < ago('1y')))
  .doc({
    summary: 'Cold storage candidates',
    details: 'Index-only; no disk reads. Verify before deleting.',
    examples: ['await stale.limit(20).run()'],
    tags: ['cleanup'],
    highlights: [{ path: 'where.0', note: 'mtime older than one year' }],
  });
```

`doc({})` **merges** over the derived doc (shallow for scalars, concat for `examples`,
`tags`, `seeAlso`, `highlights`).

### 5.3 Dynamic docs

```js
const dyn = files()
  .param('ext', { type: 'text', default: 'mp4' })
  .doc(cfg => ({
    summary: `Files with extension ${cfg.params.ext}`,
    details: cfg.params.ext === 'mp4'
      ? 'MP4 truncation needs a tail read of up to 64 KiB per file.'
      : 'No format-specific check for this extension yet.',
    highlights: [{ path: 'params.ext', note: 'changing this changes the cost' }],
    completions: [{ prefix: 'truncated', insert: 'truncated()', doc: 'test container truncation' }],
  }));
```

`cfg` = `{ params, ir, cost, gen }`. The function must be **pure** — it is re-invoked
whenever the doc is requested, including inside the model's reference rendering.

### 5.4 Consumers of `DocNode`

| Consumer | Uses |
|---|---|
| UI help panel | `summary`, `details` (markdown), `highlights` (outline widgets) |
| UI form generator | `params` |
| autocomplete | `completions` + grammar successors |
| error messages | `completions` for "did you mean", `examples[0]` for usage |
| agent reference | `toPrompt()` |
| tests | asserts every built-in has `summary` non-empty and ≥ 1 runnable example |

---

## 6. Mutations: plan → approve → apply

```js
const plan = await files()
  .where(pure(f => f.path.startsWith('/home/manuel/Downloads/') && f.size > GB(1)))
  .plan('trash', { expect: { paths: 12, bytes: 34_200_000_000 } });

plan.doc();     // DocNode: what will happen, which paths, how many bytes, what drifts
plan.preview;   // ≤ 50 rows, always
await plan.apply({ token: plan.token });   // throws if the set drifted or the token expired
```

| Rule | Reason |
|---|---|
| No verb performs a write directly | a model must never hold a write primitive |
| `expect` is checked at apply | the world may have changed between plan and apply |
| Token is single-use, TTL 10 min | replay safety |
| Every apply writes a `mutation/<ts>-<id>` document | human-readable audit, replayable |
| `ui.approve` sheet is the human gate | the page cannot silently approve |

Ops: `trash` (move to a trash dir), `tag`, `untag`, `quarantine` (move + record verdict),
`forget` (drop an index path until the next scan). There is no `unlink` op.

---

## 7. Fragments

```js
fragments.define('media', {
  methods: {
    videos() { return this.where(pure(f => /\.(mp4|mkv|mov|webm)$/i.test(f.path))); },
    byContainer() { return this.groupBy('kind'); },
  },
  attributes: { minSeconds: 0 },
  doc: { tags: ['media'], seeAlso: ['api.media'] },
  requires: ['kind'],
});

fragments.doc('media');                 // DocNode for the fragment itself
const media = fragments.use('media');   // install on one component
install(media);                         // global install
```

| Slot | Adds | Constraints |
|---|---|---|
| `methods` | new verbs | may only use public verbs of `this` |
| `attributes` | new chainable settings, visible in `params()` | must declare a default |
| `doc` | merged docs/tags/completions | cannot remove or reword existing verbs |
| `requires` | index columns / checks / provider features | missing ⇒ `unavailable` naming the requirement |

---

## 8. Proxy diagnostics

| Error class | Trigger | Message shape |
|---|---|---|
| `UnknownMember` | `q.wher(...)` | `\`wher\` is not part of files() · did you mean \`where\`? · usage: where(pred)` |
| `ArityError` | `q.where()` | `where(pred) needs 1 argument (pred); got 0 · usage: where(pred) — filters by a pure predicate` |
| `TypeError` | `q.limit('10')` | `limit(n) wants a number; got string "10"` |
| `PureRequired` | `q.where(f => …)` | `wrap build-time predicates in pure(…): where(pure(f => f.size > 1))` |
| `NotCalled` | `q.run` (no call) | `run is a method — call it: run()` |
| `NotThenable` | `await q` | `components are not promises; use await q.run()` |
| `Immutable` | `q.limit = 3` | `components are immutable; limit(n) returns a new one` |
| `Destructive` | `fx.delete(...)` | `deletes are plans, not calls: await fx.plan('trash', {of})` |
| `UnknownParam` | `pure((f, cfg) => cfg.mnMB)` | `unknown param \`mnMB\`; declared: minMB, older` |
| `Unavailable` | fragment verb without `requires` | `videos() requires the \`kind\` index column; this gen has none` |

Every message ends with a `usage:` line derived from the same `DocNode` the UI shows.
That is deliberate: **one source of truth for help, autocomplete and errors.**

---

## 9. Cost, caching, serialization

| Concept | Rule |
|---|---|
| Cache key | `blake3(canonical(ir)) + '@' + gen + ':' + providerSig` |
| Cache store | SQL `q_results`; page memo is an LRU of the same keys |
| Invalidation | new `gen`; `.fresh()`; `.cache('0')` |
| What is never cached | file bytes; verdicts are cached by `(path,size,mtime,algoVersion)` |
| `explain()` | mandatory before any `expensive` check; the UI shows `bytes` next to Run |
| `canonical(ir)` | sorted keys, no whitespace, functions as `{src, hash}`, numbers unformatted |
| `toIR()` | `{ ir: 1, nodes: [...], root: id }`; unknown `op` ⇒ `unknown_op` at load |

```js
q.cache('1h');    // TTL
q.fresh();        // bypass
q.explain();      // { rows, scanned, bytes, cache, estMs, plan }
```

---

## 10. Example index (all executable; they are the fixture tests)

| # | What it shows | Component |
|---|---|---|
| 1 | direct size of a dir | `fx.dir('/home/manuel')` |
| 2 | filter + explain + cache hit | `tree(p).where(pure(f => f.size > MB(500)))` |
| 3 | order + limit + total | `files().orderBy('size','desc').limit(20)` |
| 4 | group by extension | `.groupBy('ext')` |
| 5 | params + bind | `.param('minMB', …).bind({minMB: 5000})` |
| 6 | authored doc, saved view | `.doc({summary: …})` + `views.save('cold', q)` |
| 7 | dynamic doc | `.doc(cfg => ({summary: …}))` |
| 8 | fragment | `install(fragments.use('media'))` → `.videos()` |
| 9 | verify with budget | `.verify({checks:['magic','truncated'], budgetMB: 64})` |
| 10 | duplicates, two passes | `.dupes({by:'size'})` → `.hash({algo:'xxh3'})` |
| 11 | plan + approve + apply | `.plan('trash', {expect: …})` |
| 12 | an agent eval | `return` a small object of aggregates |
| 13 | full investigation DAG | dirs + params + doc + verify |
| 14 | counter-example | `fetch('/api/all')` — what not to do |

The full text of each lives in the intern guide, §6.

---

## 11. What the model sees (`toPrompt()`)

```
files() · size>500MB · limit 10
  → Entry[10]        cost: rows 10, bytes 0 (cached)
  where(pred)        filters by a pure predicate     [pure]
  groupBy(key)       aggregate: {key, bytes, files}
  orderBy(f,dir)     sort
  limit(n) | top(n)  bounded list; run({withTotal:true}) reports the pre-limit count
  verify({checks,budgetMB})  reads bytes; call explain() first
  run() explain() plan(op,{expect}) doc()
  examples:
    await files().where(pure(f => f.size > MB(500))).limit(10).run()
```

Rules for `toPrompt()`: ≤ 2 KB, no markdown fences, examples truncated to the first two,
`params` rendered as `name: type(default) — doc`.
