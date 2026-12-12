const index = require('./lib/disk.js').scanner(
  use('sql'),
  use('alarm'),
  use('hostfs'),
  use('time'),
);
defineActor({
  actions: {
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
    'q.runMany': {
      requires: 'admin',
      run(ctx, args) {
        if (!Array.isArray(args.binds) || args.binds.length > 16)
          throw new Error('at most 16 binds');
        return {
          results: args.binds.map(function (b) {
            return Object.assign({ id: b.id }, index.run(b.ir));
          }),
        };
      },
    },
  },
  alarms: {
    'scan.step'(ctx, data) {
      return index.step(ctx, data);
    },
  },
});
