const spec = require('./spec.js');

// Shared turn budget for iterating bindings and directory enrichments.
const queryBudgetMs = 3500;
function actions(sql, db, currentGen, runIr, validate, read, write) {
  function savedIr(id) {
    const r = sql.one('SELECT ir FROM saved_views WHERE id = ?', id);
    return r ? JSON.parse(r.ir) : null;
  }
  function validateBindings(ctx, tile) {
    for (const block of tile.blocks) {
      for (const item of [block].concat(block.items || [])) {
        if (!item || !item.bind || !item.bind.q) continue;
        const errors = validate(item.bind.q);
        if (errors.length) ctx.fail('invalid_argument', errors.join('; '));
      }
    }
  }
  return {
    // one round trip for a whole tile: bound the total work
    'q.runMany': { requires: read, run(ctx, args) {
      const binds = (args && args.binds) || [];
      if (!Array.isArray(binds) || binds.length > 16) ctx.fail('invalid_argument', 'q.runMany takes at most 16 binds');
      const out = [];
      const t0 = Date.now();
      for (const b of binds) {
        try {
          if (Date.now() - t0 > queryBudgetMs) { out.push({ id: b.id, error: 'budget', message: 'this tile asked for more than one turn of work' }); continue; }
          if (b.rows) { out.push({ id: b.id, rows: b.rows, total: b.rows.length, cached: false, ms: 0 }); continue; }
          if ('value' in b) { out.push({ id: b.id, value: b.value, rows: [], total: 1, cached: false, ms: 0 }); continue; }
          const ir = b.ir || (b.saved ? savedIr(b.saved) : null);
          if (!ir) { out.push({ id: b.id, error: 'not_found', message: 'no query for ' + b.id }); continue; }
          const r = runIr(ir);
          out.push({ id: b.id, rows: r.rows, total: r.total, cached: r.cached, ms: r.ms, explain: r.explain });
        } catch (e) {
          out.push({ id: b.id, error: e.code || 'unavailable', message: e.message });
        }
      }
      return { results: out };
    } },

    'q.save': { requires: write, run(ctx, args) {
      if (!args || !args.id || !args.ir) ctx.fail('invalid_argument', 'q.save wants { id, title, ir, doc? }');
      const errs = validate(args.ir);
      if (errs.length) ctx.fail('invalid_argument', 'invalid query: ' + errs.join('; '));
      sql.run('INSERT OR REPLACE INTO saved_views(id, title, ir, doc, by, at) VALUES (?,?,?,?,?,?)',
        args.id, args.title || args.id, JSON.stringify(args.ir), args.doc ? JSON.stringify(args.doc) : null, ctx.visitor.id, ctx.now);
      return { id: args.id };
    } },

    'q.list': { requires: read, run() {
      return sql.all('SELECT id, title, ir, at, runs FROM saved_views ORDER BY at DESC');
    } },

    'tile.create': { requires: write, run(ctx, args) {
      if (!args || !args.spec) ctx.fail('invalid_argument', 'tile.create wants { spec }');
      const r = spec.validate(args.spec);
      if (!r.ok) {
        const first = r.issues.filter(function (i) { return i.severity === 'error'; })[0];
        ctx.fail('invalid_argument', 'spec at ' + (first.path || '(root)') + ': ' + first.message + (first.fix ? ' — ' + first.fix : ''));
      }
      // idempotent by (owner, title): an eval that runs twice updates, never duplicates
      const existing = db.collection('tiles').get().docs.filter(function (d) {
        const t = d.data();
        return t && t.by === ctx.visitor.id && t.title === r.spec.title;
      })[0];
      const id = args.id || (existing ? existing.id : String(r.spec.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + ctx.now.toString(36).slice(-4));
      validateBindings(ctx, r.spec);
      r.spec.id = id;
      r.spec.by = ctx.visitor.id;
      r.spec.at = ctx.now;
      db.doc('tiles/' + id).set(r.spec);
      return { id: id, view: 'tile:' + id, gen: currentGen(), updated: !!existing, issues: r.issues.filter(function (i) { return i.severity === 'warn'; }) };
    } },

    'tile.update': { requires: write, run(ctx, args) {
      if (!args || !args.id) ctx.fail('invalid_argument', 'tile.update wants { id, patch }');
      const doc = db.doc('tiles/' + args.id);
      const cur = doc.get();
      if (!cur.exists) ctx.fail('not_found', 'no tile ' + args.id);
      const merged = Object.assign({}, cur.data(), args.patch || {});
      const r = spec.validate(merged);
      if (!r.ok) ctx.fail('invalid_argument', 'spec: ' + r.issues[0].message);
      validateBindings(ctx, r.spec);
      r.spec.id = args.id; r.spec.by = ctx.visitor.id; r.spec.at = ctx.now;
      doc.set(r.spec);
      return { id: args.id, view: 'tile:' + args.id };
    } },

    'tile.list': { requires: read, run(ctx) {
      return db.collection('tiles').get().docs.map(function (d) {
        const t = d.data() || {};
        return { id: d.id, title: t.title, icon: t.icon, kind: t.kind || 'tile', blocks: (t.blocks || []).length, by: t.by, at: t.at };
      }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    } },

    'tile.delete': { requires: write, run(ctx, args) {
      const doc = db.doc('tiles/' + args.id);
      const cur = doc.get();
      if (!cur.exists) ctx.fail('not_found', 'no tile ' + args.id);
      doc.delete();
      return { id: args.id, deleted: true };
    } },

    'tile.get': { requires: read, run(ctx, args) {
      const doc = db.doc('tiles/' + args.id);
      const cur = doc.get();
      return cur.exists ? cur.data() : null;
    } },

  };
}
module.exports = { actions, queryBudgetMs };
