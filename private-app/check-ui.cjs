// Replay real actor replies into the staged page. VM runs our worker source
// and synthetic test expressions only. This does not test browser CSP.
const { JSDOM } = require('jsdom');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { MessageChannel } = require('node:worker_threads');
const data = JSON.parse(fs.readFileSync(0));
let scanStatus = { ...data.status, state: 'running', phase: 'upload', walked: 123,
  current: 0, files: 0, totals: null };
const dir =
  process.argv[2] || 'state/' + fs.readdirSync('state').find((n) => n.startsWith('bundle.'));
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
let stream, download, copied, denyCopy = false;
Object.defineProperty(w.navigator, 'clipboard', { value: {
  async writeText(text) {
    if (denyCopy) throw Error('permission denied');
    copied = text;
  }
}});
let preferences = Object.freeze({
  titles: Object.freeze({}),
  generated: Object.freeze({}),
});
const savedThreads = [
  { id: 'old', created: '2026-12-12T01:02:03Z', updated:'2026-12-12T02:03:04Z', key: 'ncdu:disk:medium', title: 'Older analysis' },
];
const recording = [
  {
    question: { id:'q-old', at:1797040000000, text: 'Original question' },
    answer: {
      id:'run-old', model:'test-model', status: 'finished',
      parts: [
        { kind: 'thinking', id: 'first', text: 'Recorded thinking' },
        {
          kind: 'tool',
          id: 'old-eval',
          name: 'eval',
          input: { code: 'return await ui.remove("mine")' },
          result: 'Recorded result',
          executor: { assignmentId: 'private-id' },
        },
        { kind: 'tool', id:'history', name:'eval', status:'success',
          result: JSON.stringify({preview:'shown', spec:{title:'History',blocks:[{kind:'actions'}]},
            results:[{rows:[{path:'/demo/<img>',alloc:1024}],total:1}]}) },
        { kind: 'text', id: 'answer', text: '# Recorded reply\n\nSummary' },
      ],
    },
  },
];
const samples = [];
const mods = {
  sample: async (prompt, options) => {
    samples.push({ prompt, options });
    if (samples.length > 1) return { text: 'incomplete {' };
    return {
      text: JSON.stringify({
        title: 'Model title',
        summary: 'Review local storage <img> and file extensions.',
      }),
    };
  },
  slop: {
    async call(action, args) {
      actions.push(action);
      if (action === 'scan.status') return scanStatus;
      if (action === 'scan.list' || action === 'scan.errors') return [];
      if (action === 'q.list') return [];
      if (action === 'q.runMany') {
        return {results:args.binds.map(({id,ir}) => {
          if (ir.op === 'whereJs') return { id, error:'unavailable',message:'only declarative queries are available' };
          return { ...data.results[0], id };
        })};
      }
      if (action === 'q.run')
        return data.results[JSON.stringify(args.ir).includes('"dirs"') ? 0 : 1];
      if (action === 'file.stat') return data.results[1].rows[0];
      throw Error(action);
    },
  },
  user: { me: async () => ({ id: 'owner' }) },
  db: {
    collection: () => ({ get: async () => ({ docs: [] }) }),
    doc: (path) => ({
      get: async () => ({
        exists: path === 'threads/owner' && !!preferences,
        data: () => preferences,
      }),
      set: async (data) => {
        if (path === 'threads/owner') {
          preferences = structuredClone(data);
          Object.freeze(preferences.titles);
          Object.freeze(preferences.generated);
        }
      },
    }),
  },
  downloads: {
    save: async (req) => {
      download = req;
    },
  },
  agent: {
    list: async () => savedThreads.slice(),
    transcript: async (id) => (id === 'old' ? recording : []),
    async open(key, options) {
      if (options) assert.match(options.system, /xychart-beta/);
      let row = savedThreads.find((t) => t.key === key);
      if (!row) {
        row = { id: 's' + savedThreads.length, key, title: options.title };
        savedThreads.push(row);
      }
      return {
        id: row.id,
        close() {},
        async delete() {
          savedThreads.splice(savedThreads.indexOf(row), 1);
        },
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
async function until(f, attempts = 100) {
  for (let i = 0; i < attempts; i++) {
    if (f()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw Error(
    doc.querySelector('.chat')?.textContent ||
      doc.body.textContent.slice(0, 800),
  );
}
async function test() {
  await until(() => doc.querySelectorAll('.index-wait').length === 2);
  assert.match(doc.querySelector('#status').textContent, /Upload.*123 rows received/);
  assert.equal(doc.querySelector('#rescan').textContent, 'Refresh');
  assert(!actions.some((a) => ['q.run', 'q.runMany', 'q.explain'].includes(a)));
  const composer = doc.querySelector('.composer');
  composer.value = 'keep this while scanning';
  scanStatus = data.status;
  await until(
    () =>
      doc.querySelector('.files-table tbody') &&
      doc.querySelector('.nav-table tbody'),
    500, // Allow two 2.5s status polling intervals.
  );
  assert.equal(doc.querySelector('.composer').value, 'keep this while scanning');
  assert(!doc.querySelector('.index-wait'));
  console.log('First scan waits without queries, then loads both panes automatically');
  assert.match(doc.querySelector('#status').textContent, /partial/);
  assert.match(doc.querySelector('.files-table').textContent, /<img/);
  assert(!doc.querySelector('img'));
  const box = doc.querySelector('.composer');
  function send(text) {
    box.value = text;
    doc.querySelector('.chat-buttons .primary').click();
  }
  await until(
    () =>
      doc.querySelector('.thread-tab.selected') &&
      !doc.querySelector('.new-thread').disabled,
  );
  assert.match(
    doc.querySelector('.transcript').textContent,
    /Recorded thinking.*Recorded result.*Recorded reply/,
  );
  assert.equal(turns.length, 0);
  assert(!actions.includes('tile.delete'));
  assert.match(doc.querySelector('.recorded-preview').textContent, /History.*<img>/);
  assert(!doc.querySelector('.recorded-preview button, .recorded-preview img'));
  assert(!actions.includes('q.runMany'));
  assert.equal(download, undefined);
  doc.querySelector('.disk-report .report-md').click();
  await until(() => download);
  assert.equal(download.data, '# Recorded reply\n\nSummary');
  assert(w.NCDU.dock.tileOf(w.NCDU.ui.state.layout,'reports'));
  assert(!doc.querySelector('.report-library'));
  doc.querySelector('.open-report').click();
  assert.match(doc.querySelector('.report-library').textContent,/Recorded reply/);
  assert.equal(doc.querySelector('.report-picker').options.length,1);
  w.NCDU.ui.open('files');
  download = null;
  const add = doc.querySelector('.new-thread');
  const menu = doc.querySelector('.thread-actions');
  function choose(action) {
    menu.value = action;
    menu.dispatchEvent(new w.Event('change'));
  }
  const historyButton = doc.querySelector('.history-open');
  const items = () => doc.querySelectorAll('.history-item');
  const search = doc.querySelector('.thread-history input[type=search]');
  const only = doc.querySelector('.thread-history input[type=checkbox]');
  box.value = 'keep my unsent draft';
  doc.querySelector('.thread-close').click();
  await until(() => !menu.disabled && preferences?.closed.includes('old'));
  assert.equal(savedThreads.length, 1);
  assert.equal(doc.querySelectorAll('.thread-tab').length, 0);
  choose('refresh');
  await until(() => !menu.disabled);
  assert.equal(doc.querySelectorAll('.thread-tab').length, 0);
  historyButton.click();
  only.click();
  assert.equal(items().length, 1);
  assert.match(items()[0].textContent, /Reopen.*Recorded reply/);
  assert.doesNotMatch(items()[0].textContent, /thinking|Recorded result/);
  search.value = 'no matching phrase';
  search.dispatchEvent(new w.Event('input'));
  assert.equal(items().length, 0);
  search.value = 'REPLY';
  search.dispatchEvent(new w.Event('input'));
  items()[0].click();
  await until(() => !menu.disabled && preferences.active === 'old');
  assert.equal(box.value, 'keep my unsent draft');
  assert.equal(preferences.closed.length, 0);
  assert.equal(samples.length, 0);
  choose('rename');
  doc.querySelector('.thread-edit input').value = 'Renamed';
  doc.querySelector('.thread-edit .primary').click();
  await until(() => !menu.disabled && preferences?.titles.old === 'Renamed');
  choose('summary');
  assert.equal(samples.length, 0);
  doc.querySelector('.thread-edit .primary').click();
  await until(() => !menu.disabled && preferences.generated?.old);
  assert.equal(samples.length, 1);
  assert.equal(samples[0].options.tools, undefined);
  assert.match(samples[0].prompt, /Recorded reply/);
  assert.doesNotMatch(
    samples[0].prompt,
    /Recorded thinking|Recorded result|remove|private-id/,
  );
  assert.match(items()[0].textContent, /Renamed.*local storage.*AI summary/);
  assert(!items()[0].querySelector('img'));
  doc.querySelector('.history-head button').click();
  choose('summary');
  doc.querySelector('.thread-edit .primary').click();
  await until(() => !menu.disabled && samples.length === 2);
  assert.match(
    doc.querySelector('#toast').textContent,
    /No usable description/,
  );
  assert.match(preferences.generated.old.summary, /local storage/);
  assert.equal(preferences.titles.old, 'Renamed');
  console.log(
    'Close, reopen, filter, drafts, local and confirmed AI descriptions, failed regeneration passed',
  );
  choose('json');
  await until(() => download && !menu.disabled);
  assert.equal(JSON.parse(download.data).turns.length, 1);
  const exported = JSON.parse(download.data);
  assert.equal(exported.id,'old');
  assert.equal(exported.created,'2026-12-12T01:02:03.000Z');
  assert.equal(exported.turns[0].round,1);
  assert(!download.data.includes('private-id'));
  choose('md');
  await until(() => download.filename.endsWith('.md') && !menu.disabled);
  assert.match(download.data, /Recorded result/);
  assert.match(download.data,/Thread old · round 1 · run run-old · message q-old/);
  choose('copy');
  await until(() => !menu.disabled && copied?.includes('Recorded result'));
  assert(!copied.includes('private-id'));
  doc.querySelector('.copy-round').click();
  assert.match(copied,/Original question[\s\S]*Recorded result[\s\S]*Recorded reply/);
  doc.querySelector('.copy-reference').click();
  assert.match(copied,/Thread old · round 1 · run run-old/);
  choose('reference');
  await until(() => !menu.disabled && !copied.includes('round 1'));
  assert.match(copied,/Thread old/);
  doc.querySelector('.copy-code').click();
  assert.equal(copied,recording[0].answer.parts[1].input.code);
  doc.querySelector('.copy-result').click();
  assert.equal(copied,'Recorded result');
  denyCopy = true;
  doc.querySelector('.copy-result').click();
  await until(()=>doc.querySelector('.copy-dialog textarea'));
  assert.equal(doc.querySelector('.copy-dialog textarea').value,'Recorded result');
  doc.querySelector('.copy-dialog button').click();
  denyCopy = false;
  add.click();
  await until(() => !add.disabled && savedThreads.length === 2);
  assert(
    !doc.querySelector('.transcript').textContent.includes('Recorded reply'),
  );
  assert.notEqual(preferences.active, 'old');
  choose('others');
  await until(() => !menu.disabled && preferences.closed.includes('old'));
  assert.equal(savedThreads.length, 2);
  assert.equal(doc.querySelectorAll('.thread-tab').length, 1);
  historyButton.click();
  only.click();
  assert.equal(items().length, 1);
  items()[0].click();
  await until(() => !menu.disabled && preferences.active === 'old');
  assert.equal(
    doc.querySelector('.thread-tab.selected').textContent,
    'Renamed',
  );
  assert.equal(turns.length, 0);
  doc.querySelectorAll('.thread-tab')[0].click();
  await until(() => !menu.disabled && preferences.active !== 'old');
  choose('delete');
  assert.equal(savedThreads.length, 2);
  doc.querySelector('.thread-edit .primary').click();
  await until(() => !menu.disabled && savedThreads.length === 1);
  add.click();
  await until(() => !add.disabled && savedThreads.length === 2);
  console.log(
    'Replay, thread creation, rename, switch, exports and confirmed deletion passed',
  );
  send('/eval return (await source("pc").at(1).files().top(3).run()).rows.length');
  await until(() => doc.querySelector('.eval-out')?.textContent === '2');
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
  assert.equal(turns[2].text, '2');
  assert(
    !/^Thread /.test(doc.querySelector('.thread-tab.selected').textContent),
  );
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
  assert.equal(thought.open,true);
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
  thought.open = true;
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
  assert.equal(thought.open,true);
  assert(parts.querySelector('.tool-code .hljs-keyword'));
  assert.equal(parts.querySelectorAll('.evalcard').length, 1);
  assert.equal(parts.lastElementChild.querySelector('b').textContent, 'End');
  await until(() => !add.disabled);
  parts.querySelector('.report-answer').click();
  assert.equal(parts.querySelectorAll('.report-md').length, 1);
  assert.equal(parts.lastElementChild.querySelector('b').textContent, 'End');
  box.value = 'Only review test fixtures.';
  const draft = doc.querySelector('.write-report');
  draft.click();
  const request = box.value;
  draft.click();
  assert.match(request, /xychart-beta.*\n\nAdditional context:\nOnly review test fixtures\./);
  assert.equal(box.value, request);
  assert.equal(turns.length, 5);
  const report = '# Disk review\n\n**Findings**\n\n|path|alloc|\n|---|---|\n|/demo/test|4096|\n\n```query\nfiles().top(3)\n```';
  stream = null;
  download = null;
  const before = actions.filter((action) => action.startsWith('q.')).length;
  send('stream');
  await until(() => stream);
  const output = doc.querySelector('.msg:last-child .parts');
  stream.onAnswer({
    parts: sequence.slice(0,-1).concat({ kind: 'text', id: 'report', text: report, streaming: true }),
  });
  await until(() => output.querySelector('.report-paper table'));
  assert(!output.querySelector('.report-md, .inline-card'));
  stream.resolve({text:'Before\n\n' + report, truncated:true});
  await until(() => !add.disabled && output.querySelector('.report-md'));
  assert.equal(output.querySelector('.report-head b').textContent, 'Partial report');
  assert(!download);
  output.querySelector('.report-md').click();
  await until(() => download);
  assert.equal(download.data, report);
  assert.equal(download.filename, 'ncdu-disk-review.md');
  assert.equal(actions.filter((action) => action.startsWith('q.')).length, before);
  const library = () => doc.querySelector('.report-library');
  assert(library().querySelector('table'));
  assert.equal(library().querySelector('b').textContent, 'Partial report');
  assert.equal(library().querySelector('.report-picker').options.length,2);
  assert.match(library().textContent, /Recorded reply/);
  library().querySelector('.report-picker-bar button').click();
  assert.equal(copied,report);
  stream = null;
  send('stream');
  await until(() => stream);
  stream.onAnswer({id:'run-next',parts:[{kind:'text',id:'report-2',text:'# Second report'}]});
  stream.resolve({text:'# Second report'});
  await until(() => !add.disabled && library()?.querySelector('h1')?.textContent==='Second report');
  const picker = library().querySelector('.report-picker');
  assert.equal(picker.options.length,3);
  picker.value=[...picker.options].find(o=>o.textContent.includes('Disk review')).value;
  picker.dispatchEvent(new w.Event('change'));
  assert.equal(library().querySelector('h1').textContent,'Disk review');
  assert.equal(actions.filter((action) => action.startsWith('q.')).length, before);
  console.log('Report drafts, ordered stream, static replay, partial output and isolated download passed');
  auto.click();
  async function ask(code) {
    const n = turns.length;
    send(code);
    await until(() => turns.length > n && !add.disabled);
    return turns[n].text;
  }
  const overview = await ask('return fx.overview()');
  assert.match(overview, /status:[\s\S]*state:/);
  assert.match(overview, /snapshots: \[\]/);
  assert.match(overview, /errors: \[\]/);
  const modified = await ask('return fx.modified(86400, 259200)');
  assert.match(modified, /1970-01-02/);
  assert.match(modified, /daysSinceModification: 2/);
  const help = await ask('return help("tiles")');
  assert.match(help, /return ui.preview/i);
  assert.match(help, /Directories/);
  const rawCode = 'const obj={a:42};return obj';
  await ask(rawCode);
  const card = [...doc.querySelectorAll('.evalcard')].at(-1);
  await until(()=>card.querySelector('.tool-code').textContent.includes('\n'));
  assert(card.querySelector('.tool-code .hljs-keyword'));
  assert(card.querySelector('.eval-out .hljs-attr'));
  card.querySelector('.copy-code').click();
  assert.equal(copied,rawCode);
  card.querySelector('.copy-result').click();
  assert.equal(copied,'a: 42');
  const pre = doc.createElement('pre');
  pre.raw = 'return <img>';
  await w.NCDU.highlight(pre,pre.raw,'javascript');
  assert(!pre.querySelector('img'));
  assert.equal(pre.textContent,pre.raw);
  const plain = await ask('return {preview:"ordinary output"}');
  assert.equal(plain,'preview: ordinary output');
  const combined = await ask('return {paths:help("paths"),dirs:help("dirs")}');
  assert.match(combined, /withActivity/);
  assert.match(combined, /paths.*run\(\)/);
  assert.match(await ask('return files().groupBy("ext").doc()'), /key, bytes, alloc, files/);
  assert.match(await ask('return ui.help()'), /ui.preview/);
  assert.equal(await ask('return ui.validate({title:"valid",blocks:[ui.table(files().top(3))]}).ok'), 'true');
  const invalid = await ask('return ui.preview({ title: "Bad", blocks:[ui.table(files().groupBy("ext"),{columns:["ext"]})] })');
  assert.match(invalid, /Unknown column.*key/);
  const bad = await ask('return ui.preview({title:"Unsafe",blocks:[{kind:"table",columns:["path"],bind:{q:{op:"whereJs",src:"x=>true",of:{op:"files"}}}}]})');
  assert.match(bad,/only declarative/);
  const batches = actions.filter(a=>a==='q.runMany').length;
  const preview = JSON.parse(await ask(w.NCDU.docs.help.examples("cleanup")));
  assert.equal(preview.preview,"shown");
  assert.equal(preview.saved,false);
  assert.equal(preview.spec.blocks[0].bind.q.activity,true);
  assert.equal(actions.filter(a=>a==='q.runMany').length,batches+1);
  const container = doc.querySelector('.preview-container');
  assert(container.querySelector('button.disk-path'));
  assert(container.querySelector('.tile.inline tbody tr'));
  assert.match(container.textContent,/open as tile/);
  assert(!container.querySelector('details .tile'));
  assert(!actions.includes('tile.create'));
  assert(!actions.includes('q.save'));
  const extra = JSON.parse(await ask('return {preview:await ui.preview({title:"Test",blocks:[ui.table(files().top(1))]}),status:"extra"}'));
  assert.equal(extra.preview, 'shown');
  assert.match(extra.output,/status: extra/);
  await ask('return ui.preview({title:"Metadata",subtitle:{html:"<img>"},blocks:[ui.table(files().top(1),{title:{html:"<img>"}})]})');
  assert(!doc.querySelector('.preview-container img'));
  for (const key of w.NCDU.docs.help('examples').split(', ')) {
    const result = await ask(w.NCDU.docs.help.examples(key));
    assert.doesNotMatch(result, /^error:/i, key);
  }
  console.log('Long help, bad columns, rejected SQL, single-fetch preview and no writes passed');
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
