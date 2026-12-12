// agent.js — the chat pane: one eval tool, streamed answers, and live cards in the answer.
// The eval itself runs in eval-worker.js (no DOM, no claude, only the API).
(function (root) {
  var N = (root.NCDU = root.NCDU || {});
  var h = N.h, bytes = N.fmt.bytes;

  var worker = null, seq = 0, pending = {};

  function startWorker() {
    if (worker) return worker;
    worker = new Worker('ui/eval-worker.js');
    worker.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === 'call') {
        N.bridge.call(m.action, m.args).then(function (v) {
          worker.postMessage({ type: 'reply', id: m.id, ok: true, value: v });
        }).catch(function (err) {
          worker.postMessage({ type: 'reply', id: m.id, ok: false, message: err.message, code: err.code });
        });
        return;
      }
      if (m.type === 'open' && N.ui) {
        N.ui.reloadTiles().then(function () { N.ui.open(m.view); });
        N.bridge.toast('tile ready: ' + m.view);
        return;
      }
      if (m.type === 'result') {
        var p = pending[m.id];
        if (!p) return;
        delete pending[m.id];
        p(m);
      }
    };
    return worker;
  }

  function evalCode(code) {
    return new Promise(function (resolve) {
      var id = ++seq;
      pending[id] = resolve;
      startWorker().postMessage({ type: 'eval', id: id, code: code });
      setTimeout(function () { if (pending[id]) { delete pending[id]; resolve({ ok: false, text: 'eval did not answer within 60 s (the worker may be stuck on a slow query)', ms: 60000 }); } }, 60000);
    });
  }

  // ---- inline cards: ```stat / ```tile / ```query / ```svg, hydrated in place
  function renderAnswer(md) {
    var r = N.md.render(md);
    var wrap = h('div.answer.md', { html: r.html });
    if (!r.cards.length) return wrap;
    var slots = wrap.querySelectorAll('.inline-card');
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      var card = r.cards[+slot.getAttribute('data-card')];
      if (!card) continue;
      N.clear(slot);
      try { slot.appendChild(cardNode(card)); }
      catch (e) { slot.appendChild(h('div.blockerr', 'this card is broken: ' + e.message)); }
    }
    return wrap;
  }

  function cardNode(card) {
    if (card.kind === 'svg') {
      var box = h('div.figure');
      box.innerHTML = card.body;                    // the figure body is authored SVG
      return box;
    }
    if (card.kind === 'stat') {
      var parts = card.body.split('·').map(function (s) { return s.trim(); });
      return h('div.stat.inline', [h('div.stat-v', parts[0] || ''), h('div.stat-l', parts.slice(1).join(' · '))]);
    }
    var parsed = null, parseError = '';
    try { parsed = JSON.parse(card.body); } catch (e) { parseError = e && e.message ? e.message : String(e); }
    if (!parsed) return h('div.blockerr', 'this ' + card.kind + ' block does not parse as JSON: ' + parseError);
    if (card.kind === 'query') {
      var spec = { v: 1, title: 'preview', blocks: [{ kind: 'table', columns: ['path', 'size'], limit: 5, bind: parsed.saved ? { saved: parsed.saved } : { q: parsed } }] };
      var t = N.tile.render(spec, { inline: true });
      var foot = h('div.inline-foot', [
        h('button.link', { onclick: function () { N.bridge.call('q.explain', { ir: parsed.saved ? null : parsed }); } }, 'explain'),
        h('span.muted', parsed.saved ? 'saved: ' + parsed.saved : 'inline IR'),
      ]);
      return h('div', [t, foot]);
    }
    // tile
    var t2 = N.tile.render(parsed, { inline: true });
    var foot2 = h('div.inline-foot', [
      h('button.link', { onclick: function () {
        N.bridge.call('tile.create', { spec: parsed }).then(function (r) {
          N.bridge.toast('kept as ' + r.view);
          N.ui.reloadTiles(); N.ui.open(r.view);
        }).catch(function (e) { N.bridge.toast(e.message, true); });
      } }, 'open as tile ↗'),
      h('button.link', { onclick: function () { navigator.clipboard && navigator.clipboard.writeText(card.body); N.bridge.toast('spec copied'); } }, 'copy spec'),
    ]);
    return h('div', [t2, foot2]);
  }

  // ---- the pane
  function render(el) {
    var thread = [];
    var composer = h('textarea.composer', { rows: 2, placeholder: 'ask about the disk — or write JavaScript yourself (eval runs with the API in scope)' });
    var log = h('div.chat-log');
    var sendBtn = h('button.btn.primary', 'send');
    var stopBtn = h('button.btn', { disabled: true }, 'stop');
    var ctl = null, session = null, current = null;

    N.clear(el).appendChild(h('div.view.chat', [
      h('div.view-hd', [
        h('h2', 'Agent'),
        h('p.muted', N.bridge.state.agentAvailable ? 'one tool: eval. Every number it reports came from a call you can read.' : 'no model here: the eval box still works (the agent capability is off for this viewer)'),
      ]),
      log,
      h('div.chat-input', [composer, h('div.chat-buttons', [sendBtn, stopBtn])]),
      h('p.muted.hint', 'try: what are the 5 biggest files, and which of them are broken? · ctrl+enter sends'),
    ]));

    function say(who, node) {
      log.appendChild(h('div.msg.' + who, [h('div.who', who === 'you' ? 'you' : who === 'agent' ? 'agent' : 'eval'), node]));
      log.scrollTop = log.scrollHeight;
      return node;
    }

    function evalCard(input) {
      var card = h('div.evalcard', [
        h('div.eval-hd', [h('code.eval-code', (input.note ? input.note + ' — ' : '') + String(input.code).split('\n')[0].slice(0, 90)), h('span.muted', 'running…')]),
        h('pre.eval-out', ''),
      ]);
      return card;
    }

    async function runTool(input) {
      var card = evalCard(input);
      say('eval', card);
      var r = await evalCode(String(input.code || ''));
      card.querySelector('.muted').textContent = (r.ms || 0) + ' ms';
      card.querySelector('.eval-out').textContent = r.text || '(no value)';
      return r.ok ? r.text : 'error: ' + r.text;
    }

    var TOOLS = [{
      name: 'eval',
      description: 'Run JavaScript against the ncdu API. Use `return` to return a value. Every number must come from a call.',
      inputSchema: { type: 'object', properties: { code: { type: 'string' }, note: { type: 'string' } }, required: ['code'] },
      execute: function (input) {
        if (!current) return Promise.reject(new Error('no message is running in this page'));
        return runTool(input);
      },
    }];

    var SYSTEM = [
      'You are the disk analyst inside ncdu-agent. You answer questions about a cached size index of one machine, and about the bytes of a few files.',
      'You act through ONE tool: eval(code). The code is the body of an async function; use `return`. console.log comes back with the result.',
      'The API is a fluent builder and it is LAZY: a component does nothing until you run it.',
      '  await files().bigger("1GB").orderBy("size","desc").top(5).run()   → {rows, total, cached, ms, explain}',
      '  await tree("/home/manuel/Videos").ext("mp4").run()',
      '  await dirs("/home/manuel").top(10).run()',
      '  files(), tree(path), dirs(path); .where(pure((f, cfg) => …)), .bigger("500MB"), .smaller(), .older("90d"), .newer(), .ext("mp4"), .kind("zip"), .under(path), .groupBy("ext"), .orderBy(field, dir), .top(n), .limit(n); .doc() on any component.',
      'Cost: explain(q) or q.explain() reports rows/scanned/bytes/cache. Call it before anything that reads bytes, and say what it will cost.',
      'Validity: await verify(paths, ["magic","truncated","empty"]) → {verdicts:[{path, verdict, checks, bytesRead}]}. fx.read(path,{range}) reads a few bytes; fx.stat(path); fx.dir(path); fx.list(path).',
      'Every number you state must come from a call. Bound lists with .top(n) and report the total separately. If a verb does not exist the error names it — read it and adapt; do not invent helpers.',
      'Deletions are plans, never calls: build it with .plan("trash", {expect}), show it, and stop for approval.',
      'You may also make views: ui.tile({v:1,title,blocks:[{kind,bind:{q}|{saved},…}]}) keeps a tile; a ```stat / ```tile / ```query fenced block in your answer shows something now. Every block binds to a query; ui.specDoc() lists the block kinds.',
      'When your answer reports more than three rows, include a ```query block (or a ```tile) so the person can look at it; for a headline number, a ```stat block. A fenced block is presentation; ui.tile is for keeping a view.',
      'Answer in a few short paragraphs of markdown and name the query behind each number.',
    ].join('\n');

    async function send() {
      var text = composer.value.trim();
      if (!text || ctl) return;
      composer.value = '';
      if (/^\/eval\s/.test(text)) {
        say('you', h('span', text));
        var out = await runTool({ code: text.replace(/^\/eval\s/, ''), note: 'manual eval' });
        return;
      }
      say('you', h('span', text));
      ctl = { abort: function () { if (session) session.stop(); } };
      stopBtn.disabled = false;
      var out = say('agent', h('div.muted', 'thinking…'));
      current = {};
      try {
        if (!N.bridge.state.agentAvailable) throw new Error('the agent capability is off for this viewer');
        session = session || await N.bridge.agent.open('ncdu:main:default', {
          title: 'ncdu', system: SYSTEM, tools: TOOLS, modelTier: 'default', maxRounds: 24, toolTimeout: 120000,
        });
        var context = 'index: gen ' + N.bridge.state.gen + ' · ' + (N.bridge.state.status ? N.bridge.state.status.files + ' files, ' + bytes(N.bridge.state.status.bytes) : '');
        var r = await session.send(text, {
          context: context,
          signal: ctl && ctl.signal,
          onText: function (e) { N.clear(out).appendChild(renderAnswer(e.text)); log.scrollTop = log.scrollHeight; },
        });
        N.clear(out).appendChild(renderAnswer(r.text));
        if (r.truncated) out.appendChild(h('p.muted', '(the run hit its round limit)'));
      } catch (e) {
        N.clear(out).appendChild(h('div.blockerr', [h('b', e.code || 'error'), h('p', e.message || String(e))]));
      } finally { ctl = null; stopBtn.disabled = true; current = null; }
    }

    sendBtn.addEventListener('click', send);
    stopBtn.addEventListener('click', function () { if (ctl) ctl.abort(); });
    composer.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send(); }
    });

    say('agent', h('div.muted', 'Ask something, or use the eval box: `/eval return await files().top(3).run()`'));
    return el;
  }

  if (N.views) N.views.agent = { title: 'Agent', about: 'one eval tool' };
  N.agent = { render: render, evalCode: evalCode, renderAnswer: renderAnswer, cardNode: cardNode, SYSTEM: null };
})(window);
