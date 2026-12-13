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
  pretendToBeVisual: true,
  url: 'http://apps.localhost/ncdu',
});
const w = dom.window,
  doc = w.document;
const actions = [],
  turns = [];
let stream;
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
        async send(code, { onAnswer }) {
          if (code === 'stream')
            return new Promise((resolve) => {
              stream = { onAnswer, resolve };
            });
          const callId = 'call-' + turns.length;
          const part = {
            kind: 'tool',
            id: callId,
            name: 'eval',
            input: { code },
            status: 'requested',
          };
          onAnswer({ parts: [part] });
          const text = await options.tools[0].execute({ code }, { callId });
          onAnswer({ parts: [{ ...part, status: 'success', result: text }] });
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
  const log = doc.querySelector('.chat-log');
  let height = 600,
    top = 400;
  Object.defineProperties(log, {
    scrollHeight: { get: () => height },
    clientHeight: { get: () => 200 },
    scrollTop: {
      get: () => top,
      set: (v) => {
        top = Math.min(height - 200, v);
      },
    },
  });
  send('stream');
  await until(() => stream);
  const parts = doc.querySelector('.msg:last-child .parts');
  const a = { kind: 'thinking', id: 'a', text: 'Considering', streaming: true };
  stream.onAnswer({ parts: [a] });
  await until(() => parts.textContent.includes('Considering'));
  const thought = parts.querySelector('details');
  thought.open = false;
  top = 120;
  log.dispatchEvent(new w.Event('scroll'));
  height = 900;
  const sequence = [
    { ...a, text: 'Considering options', streaming: false },
    { kind: 'text', id: 'b', text: 'Before' },
    {
      kind: 'tool',
      id: 'c',
      name: 'eval',
      input: { code: 'return 42' },
      status: 'success',
      result: 42,
    },
    { kind: 'thinking', id: 'd', text: 'Checking' },
    { kind: 'text', id: 'e', text: 'After', streaming: true },
  ];
  stream.onAnswer({ parts: sequence });
  await until(() => parts.children.length === 5);
  assert.equal(top, 120);
  assert.equal(thought.open, false);
  assert.deepEqual(
    [...parts.children].map((n) => n.className),
    ['thinking', 'reply', 'evalcard', 'thinking', 'reply'],
  );
  assert.equal(parts.querySelector('.eval-out').textContent, '42');
  doc.querySelector('.jump').click();
  assert.equal(top, 700);
  height = 950;
  stream.onAnswer({
    parts: sequence.concat({ kind: 'text', id: 'last', text: '**End**' }),
  });
  stream.resolve({ text: 'Before\n\nAfter\n\nEnd' });
  await until(() => parts.textContent.includes('End'));
  assert.equal(top, 750);
  assert.equal(parts.children.length, 6);
  assert.equal(parts.querySelectorAll('.evalcard').length, 1);
  assert.equal(parts.lastElementChild.querySelector('b').textContent, 'End');
  // Simulated tile hit testing uses measured rectangles supplied by the test.
  const ui = w.NCDU.ui;
  const dock = w.NCDU.dock;
  const tab = (title) =>
    [...doc.querySelectorAll('.tab')].find(
      (n) => n.textContent === title + '×',
    );
  const bodyOf = (name) =>
    tab(name).closest('.dock-tile').querySelector('.tilebody');
  function pointer(target, type, x, y) {
    target.dispatchEvent(
      new w.MouseEvent('pointer' + type, {
        button: 0,
        clientX: x,
        clientY: y,
        bubbles: true,
      }),
    );
  }
  const dest = bodyOf('Agent');
  doc.elementFromPoint = () => dest;
  dest.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 400,
    height: 200,
  });
  pointer(tab('Docs'), 'down', 50, 10);
  pointer(w, 'move', 395, 100);
  assert.equal(doc.querySelector('.drop-hint').textContent, 'Split right');
  pointer(w, 'up', 395, 100);
  assert.equal(dock.tilesOf(ui.state.layout).length, 4);
  const restored = JSON.parse(JSON.stringify(ui.state.layout));
  const agentBody = bodyOf('Agent');
  doc.elementFromPoint = () => agentBody;
  agentBody.getBoundingClientRect = dest.getBoundingClientRect;
  pointer(tab('Docs'), 'down', 50, 10);
  pointer(w, 'move', 200, 100);
  assert.equal(doc.querySelector('.drop-hint').textContent, 'Join tabs');
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.deepEqual(JSON.parse(JSON.stringify(ui.state.layout)), restored);
  assert(!doc.querySelector('.drop-hint'));
  pointer(tab('Docs'), 'down', 50, 10);
  pointer(w, 'move', 200, 100);
  pointer(w, 'up', 200, 100);
  assert.equal(dock.tilesOf(ui.state.layout).length, 3);
  const strip = tab('Agent').parentElement;
  doc.elementFromPoint = () => strip;
  strip.firstChild.getBoundingClientRect = () => ({
    left: 0,
    width: 100,
    right: 100,
  });
  pointer(tab('Docs'), 'down', 150, 10);
  pointer(w, 'move', 5, 10);
  assert(doc.querySelector('.drop-hint.marker'));
  pointer(w, 'up', 5, 10);
  assert.equal(dock.tileOf(ui.state.layout, 'agent').views[0], 'docs');
  const gutter = doc.querySelector('.gutter.row');
  gutter.previousElementSibling.getBoundingClientRect = () => ({ width: 340 });
  gutter.nextElementSibling.getBoundingClientRect = () => ({ width: 660 });
  pointer(gutter, 'down', 340, 100);
  pointer(w, 'move', 440, 100);
  pointer(w, 'up', 440, 100);
  assert.equal(ui.state.layout.sizes[0], 0.44);
  console.log(
    'Edge split, preview, Escape, join, tab reorder and gutter commit passed',
  );
  console.log(
    'Chronological reasoning, text, tools, scroll pause and resume passed',
  );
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
