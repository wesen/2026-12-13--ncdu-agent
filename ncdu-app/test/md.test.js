'use strict';
const test = require('node:test');
const assert = require('node:assert');
const md = require('../lib/md.js');

test('paragraphs, bold, italic, inline code and headings', () => {
  const r = md.render('## Title\n\nsome **bold** and *it* and `code`');
  assert.match(r.html, /<h3>Title<\/h3>/);
  assert.match(r.html, /<b>bold<\/b>/);
  assert.match(r.html, /<i>it<\/i>/);
  assert.match(r.html, /<code>code<\/code>/);
});

test('everything is escaped except the deliberate inline markup', () => {
  const r = md.render('a <script>alert(1)</script> b');
  assert.ok(r.html.indexOf('<script>') < 0);
  assert.match(r.html, /&lt;script&gt;/);
});

test('lists, tables and rules', () => {
  const r = md.render('- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n---');
  assert.match(r.html, /<ul>\n<li>one<\/li>\n<li>two<\/li>\n<\/ul>/);
  assert.match(r.html, /<th>a<\/th>/);
  assert.match(r.html, /<td>2<\/td>/);
  assert.match(r.html, /<hr>/);
});

test('ncdu: links become dispatchable elements; https links are plain', () => {
  const r = md.render('see [the tile](ncdu:tile?id=big-media) and [docs](https://example.com)');
  assert.match(r.html, /data-ncdu="ncdu:tile\?id=big-media"/);
  assert.match(r.html, /rel="noopener noreferrer"/);
});

test('the live fences become cards, in order, with their bodies', () => {
  const r = md.render('before\n\n```stat\n41.2 GB · Videos · 3 broken\n```\n\n```tile\n{"v":1,"title":"x","blocks":[]}\n```\n\n```query\n{"saved":"big"}\n```\nafter');
  assert.equal(r.cards.length, 3);
  assert.deepEqual(r.cards.map((c) => c.kind), ['stat', 'tile', 'query']);
  assert.ok(r.cards[0].body.indexOf('41.2 GB') >= 0);
  assert.ok(r.html.indexOf('data-card="2"') >= 0);
  assert.match(r.html, /<p>before<\/p>/);
  assert.match(r.html, /<p>after<\/p>/);
});

test('a fenced svg is a figure card, a plain fence is code', () => {
  const r = md.render('```svg\n<svg/>\n```\n\n```js\nconst a = 1;\n```');
  assert.equal(r.cards[0].kind, 'svg');
  assert.match(r.html, /<pre class="src lang-js">const a = 1;<\/pre>/);
});

test('a fence still streaming renders as a skeleton, never a half card', () => {
  const r = md.render('here:\n```tile\n{"v":1,"title":"partial"');
  assert.equal(r.cards.length, 0);
  assert.equal(r.pending, true);
  assert.match(r.html, /class="src pending"/);
});

test('link parsing names the verb, its args, and refuses what it cannot do', () => {
  assert.deepEqual(md.parseLink('ncdu:tile?id=big-media'), { verb: 'tile', args: { id: 'big-media' } });
  assert.deepEqual(md.parseLink('ncdu:path?p=%2Fhome%2Fmanuel'), { verb: 'path', args: { p: '/home/manuel' } });
  assert.match(md.parseLink('ncdu:nope?x=1').error, /unknown ncdu: verb/);
  assert.match(md.parseLink('https://x').error, /not a ncdu: link/);
});

test('dispatch routes to a handler and reports an unhandled verb instead of doing nothing', () => {
  const seen = [];
  const ok = md.dispatch('ncdu:path?p=/x', { path: (a) => seen.push(a.p) });
  assert.equal(ok, true);
  assert.deepEqual(seen, ['/x']);
  const toasts = [];
  md.dispatch('ncdu:ask?q=hi', {}, (m) => toasts.push(m));
  assert.match(toasts[0], /ncdu:ask is not handled here/);
});

test('{{row.field}} templates fill from a row and expose their fields for validation', () => {
  assert.equal(md.template('{{row.path}} ({{row.size}})', { path: '/a', size: 3 }), '/a (3)');
  assert.deepEqual(md.templateFields('open {{row.path}} at {{row.pth}}'), ['path', 'pth']);
});
