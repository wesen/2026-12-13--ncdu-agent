// DOM component test for the actual bundle with a deterministic Slop bridge.
const { JSDOM } = require('jsdom');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('index.html', 'utf8');
const dom = new JSDOM(html, {
  runScripts: 'outside-only',
  url: 'http://localhost/',
});
const w = dom.window;
const doc = w.document;
const hostile = '<img src=x onerror=alert(1)>';
const { status, results, expected } = JSON.parse(fs.readFileSync(0, 'utf8'));
w.claude = {
  use: async () => ({
    call: async (action, args) => {
      if (action === 'scan.status') return status;
      assert.equal(action, 'q.runMany');
      assert.equal(args.binds[0].ir.of.value, '/demo');
      return { results };
    },
  }),
};
w.fetch = () => {
  throw new Error('unexpected fetch');
};
for (const file of [
  'state/bundle/lib/fmt.js',
  'state/bundle/ui/treemap.js',
  'state/bundle/main.js',
])
  w.eval(fs.readFileSync(file, 'utf8'));
function until(predicate) {
  return new Promise((resolve) => {
    if (predicate()) return resolve();
    const observer = new w.MutationObserver(() => {
      if (predicate()) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
  });
}
process.exitCode = 1; // An unfinished DOM assertion must never pass silently.
(async () => {
  await until(() => doc.querySelector('svg rect'));
  assert.ok(
    doc
      .querySelector('.metrics')
      .textContent.includes(
        w.NCDU.fmt.bytes(expected.bytes) + ' unique length',
      ),
  );
  assert.ok(
    doc
      .querySelector('.metrics')
      .textContent.includes(w.NCDU.fmt.bytes(expected.alloc) + ' allocated'),
  );
  assert.match(doc.body.textContent, /Partial coverage/);
  assert.equal(doc.querySelector('img'), null);
  const file = [...doc.querySelectorAll('button')].find(
    (b) => b.textContent === hostile,
  );
  file.click();
  await until(() => doc.querySelector('aside').textContent.includes(hostile));
  console.log(
    'DOM: treemap, partial coverage, literal names and metadata selection passed',
  );
  dom.window.close();
  process.exit(0);
})();
