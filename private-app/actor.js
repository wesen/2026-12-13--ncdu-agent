const sql = use('sql');
const workbench = require('./lib/workbench.js');
const index = require('./lib/disk.js').scanner(
  sql,
  use('alarm'),
  use('hostfs'),
  use('time'),
);
defineActor({
  actions: Object.assign(
    workbench.actions(
      sql,
      use('db'),
      index.current,
      index.run,
      index.validate,
      'admin',
      'admin',
    ),
    {
      'scan.start': {
        requires: 'admin',
        run(ctx) {
          return index.start(ctx);
        },
      },
      'scan.status': {
        requires: 'admin',
        run() {
          return index.status();
        },
      },
      'scan.cancel': {
        requires: 'admin',
        run(ctx, args) {
          return index.cancel(ctx, args.gen);
        },
      },
      'q.run': {
        requires: 'admin',
        run(ctx, args) {
          return index.run(args.ir);
        },
      },
      'q.explain': {
        requires: 'admin',
        run(ctx, args) {
          return index.explain(args.ir);
        },
      },
      'file.stat': {
        requires: 'admin',
        run(ctx, args) {
          const gen = index.current();
          return (
            sql.one(
              'SELECT path,parent,kind,size,alloc,mtime,nlink,err FROM fs_entries WHERE gen=? AND path=?',
              gen,
              args.path,
            ) ||
            sql.one(
              'SELECT path,parent,bytes AS size,alloc,nfiles,ndirs,scanned,err FROM fs_dirs WHERE gen=? AND path=?',
              gen,
              args.path,
            )
          );
        },
      },
      'scan.errors': {
        requires: 'admin',
        run() {
          const gen = index.current();
          return {
            gen,
            total: sql.one(
              'SELECT count(*) AS n FROM fs_errors WHERE gen=?',
              gen,
            ).n,
            rows: sql.all(
              'SELECT path,err FROM fs_errors WHERE gen=? ORDER BY path LIMIT 5000',
              gen,
            ),
          };
        },
      },
    },
  ),
  alarms: {
    'scan.step'(ctx, data) {
      return index.step(ctx, data);
    },
  },
});
