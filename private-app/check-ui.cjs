// Replay real actor replies into the staged page. VM runs our worker source
// and synthetic test expressions only. This does not test browser CSP.
const { JSDOM } = require('jsdom');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { MessageChannel } = require('node:worker_threads');
const data = JSON.parse(fs.readFileSync(0));
const dir =
  'state/' + fs.readdirSync('state').find((n) => n.startsWith('bundle.'));
const read = (path) => fs.readFileSync(dir + '/' + path, 'utf8');
const dom = new JSDOM(read('index.html'), {
  runScripts: 'outside-only',
  url: 'http://apps.localhost/ncdu',
});
const w = dom.window,
  doc = w.document;
const actions = [],
  turns = [];
const mods = {
  slop: {
    async call(action, args) {
      actions.push(action);
      if (action === 'scan.status') return data.status;
      if (action === 'q.list') return [];
      if (action === 'q.run')
        return data.results[JSON.stringify(args.ir).includes('"dirs"') ? 0 : 1];
      if (action === 'file.stat') return data.results[1].rows[0];
      throw Error(action);
    },
  },
  user: { me: async () => ({ id: 'owner' }) },
  db: {
    collection: () => ({ get: async () => ({ docs: [] }) }),
    doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }),
  },
  agent: {
    async open(key, options) {
      return {
        async send(code) {
          const text = await options.tools[0].execute({ code });
          turns.push({ key, text });
          return { text };
        },
      };
    },
  },
};
w.claude = { use: async (name) => mods[name] };
w.MessageChannel = MessageChannel;
const append = doc.body.appendChild.bind(doc.body);
doc.body.appendChild = function (frame) {
  append(frame);
  if (frame.tagName === 'IFRAME') {
    assert.match(frame.srcdoc, /connect-src 'none'/);
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts');
    frame.contentWindow.postMessage = (source, _, [port]) => {
      const ctx = vm.createContext({ postMessage: (m) => port.postMessage(m) });
      ctx.self = ctx;
      vm.runInContext(source, ctx);
      port.onmessage = (m) => ctx.onmessage(m);
      port.unref();
    };
    const ready = frame.onload;
    frame.onload = null;
    ready();
  }
  return frame;
};
for (const tag of doc.scripts) w.eval(read(tag.getAttribute('src')));
async function until(f) {
  for (let i = 0; i < 100; i++) {
    if (f()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error(
    doc.querySelector('.chat')?.textContent ||
      doc.body.textContent.slice(0, 800),
  );
}
async function test() {
  await until(
    () =>
      doc.querySelector('.files-table tbody') &&
      doc.querySelector('.nav-table tbody'),
  );
  assert.match(doc.querySelector('#status').textContent, /partial/);
  assert.match(doc.querySelector('.files-table').textContent, /<img/);
  assert(!doc.querySelector('img'));
  const box = doc.querySelector('.composer');
  function send(text) {
    box.value = text;
    doc.querySelector('.chat-buttons .primary').click();
  }
  send('/eval return (await files().top(3).run()).rows.length');
  await until(() => doc.querySelector('.eval-out')?.textContent === '4');
  doc.querySelector('.files-table tbody tr').click();
  await until(() => doc.querySelector('.insp-body dl'));
  assert.equal(doc.querySelector('.composer'), box);
  send('return await ui.remove("mine")');
  const button = () => doc.querySelector('.evalcard .primary');
  await until(button);
  button().click();
  await until(() => button()?.textContent.includes('Lunaroute'));
  assert.equal(turns.length, 0);
  button().nextSibling.click();
  await until(() => turns.length === 1);
  assert.match(turns[0].text, /withheld/);
  assert(!actions.includes('tile.delete'));
  send('return await rpc("scan.start",{})');
  await until(button);
  button().click();
  await until(() => button()?.textContent.includes('Lunaroute'));
  button().click();
  await until(() => turns.length === 2);
  assert.match(turns[1].text, /unavailable/);
  assert(!actions.includes('scan.start'));
  const auto = doc.querySelector('#agent-auto');
  assert.equal(auto.checked, false);
  auto.click();
  send('return (await files().top(3).run()).rows.length');
  await until(() => turns.length === 3);
  assert.equal(turns[2].text, '4');
  assert(!button());
  send('return await ui.remove("mine")');
  await until(() => turns.length === 4);
  assert.match(turns[3].text, /unavailable/);
  assert(!actions.includes('tile.delete'));
  auto.click();
  send('return await fx.status()');
  await until(button);
  button().nextSibling.click();
  await until(() => turns.length === 5);
  assert.match(turns[4].text, /declined/);
  console.log(
    'Dock, manual eval, redraw, inspector, model RPC restrictions, withholding and Auto passed',
  );
}
test().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
