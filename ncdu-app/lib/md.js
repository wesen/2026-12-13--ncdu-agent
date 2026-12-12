// md.js — the agent's answer channel. Markdown-lite, and three fences that become live
// UI: ```stat (one number), ```tile (a small spec), ```query (a preview + cost), plus
// ```svg figures. `ncdu:` links drive the app (the dispatch table lives in ui/main.js).
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.NCDU = root.NCDU || {}).md = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var CARD_FENCES = { stat: 'stat', tile: 'tile', query: 'query', svg: 'svg' };

  // inline: code, links (ncdu: and https:), bold, italic
  function inline(s) {
    var keep = [];
    function stash(html) { keep.push(html); return '\u0000' + (keep.length - 1) + '\u0000'; }
    s = String(s);
    s = s.replace(/`([^`\n]+)`/g, function (_, c) { return stash('<code>' + esc(c) + '</code>'); });
    s = esc(s);
    s = s.replace(/\[([^\]]+)\]\(((?:ncdu:|https?:)[^)\s]*)\)/g, function (_, text, href) {
      var h = href.replace(/&amp;/g, '&');
      if (/^ncdu:/.test(h)) return '<a href="#" class="ncdu-link" data-ncdu="' + esc(h) + '">' + text + '</a>';
      return '<a href="' + esc(h) + '" target="_blank" rel="noopener noreferrer">' + text + '</a>';
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>');
    s = s.replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>');
    return s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return keep[+i]; });
  }

  // render(md) → { html, cards: [{ kind, body }], pending: bool }
  function render(src) {
    var lines = String(src == null ? '' : src).replace(/\r/g, '').split('\n');
    var out = [], cards = [], i = 0, para = [], pending = false, inList = null;

    function flushPara() {
      if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para.length = 0; }
    }
    function flushList() {
      if (inList) { out.push('</' + inList + '>'); inList = null; }
    }

    while (i < lines.length) {
      var L = lines[i];

      var fence = /^```\s*([\w-]*)\s*$/.exec(L);
      if (fence) {
        flushPara(); flushList();
        var lang = (fence[1] || '').toLowerCase();
        var body = [];
        i++;
        var closed = false;
        while (i < lines.length) {
          if (/^```\s*$/.test(lines[i])) { closed = true; i++; break; }
          body.push(lines[i++]);
        }
        if (!closed) pending = true;
        var text = body.join('\n');
        if (CARD_FENCES[lang]) {
          if (!closed) out.push('<pre class="src pending">' + esc(text) + '</pre>');
          else {
            cards.push({ kind: lang, body: text });
            out.push('<div class="inline-card" data-card="' + (cards.length - 1) + '"><div class="ic-skel">rendering ' + lang + '…</div></div>');
          }
        } else {
          out.push('<pre class="src' + (lang ? ' lang-' + lang : '') + '">' + esc(text) + '</pre>');
        }
        continue;
      }

      // heading
      var h = /^(#{1,4})\s+(.*)$/.exec(L);
      if (h) { flushPara(); flushList(); out.push('<h' + (h[1].length + 1) + '>' + inline(h[2]) + '</h' + (h[1].length + 1) + '>'); i++; continue; }

      // rule
      if (/^\s*---+\s*$/.test(L)) { flushPara(); flushList(); out.push('<hr>'); i++; continue; }

      // table: | a | b | / |---|---|
      if (/^\s*\|/.test(L) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        flushPara(); flushList();
        var head = splitRow(L);
        i += 2;
        var rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(splitRow(lines[i])); i++; }
        out.push('<table class="md"><thead><tr>' + head.map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>');
        continue;
      }

      // list
      var li = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(L);
      if (li) {
        flushPara();
        var want = /^\d/.test(li[1]) ? 'ol' : 'ul';
        if (inList && inList !== want) flushList();
        if (!inList) { inList = want; out.push('<' + want + '>'); }
        out.push('<li>' + inline(li[2]) + '</li>');
        i++;
        continue;
      }

      if (/^\s*$/.test(L)) { flushPara(); flushList(); i++; continue; }

      // blockquote / callout
      var bq = /^>\s?(.*)$/.exec(L);
      if (bq) {
        flushPara(); flushList();
        var quoted = [bq[1]];
        i++;
        while (i < lines.length && /^>\s?/.test(lines[i])) { quoted.push(lines[i].replace(/^>\s?/, '')); i++; }
        out.push('<blockquote>' + inline(quoted.join(' ')) + '</blockquote>');
        continue;
      }

      para.push(L);
      i++;
    }
    flushPara(); flushList();
    return { html: out.join('\n'), cards: cards, pending: pending };
  }

  function splitRow(L) {
    var t = L.trim().replace(/^\|/, '').replace(/\|$/, '');
    return t.split('|').map(function (c) { return c.trim(); });
  }

  // the dispatch table: every ncdu: link a person or the model can write.
  // handlers: {tile, q, path, under, check, plan, explain, ask, view, layout, spec}
  var VERBS = ['tile', 'q', 'path', 'under', 'check', 'plan', 'explain', 'ask', 'view', 'layout'];

  function parseLink(href) {
    var m = /^ncdu:([a-z]+)\?(.*)$/.exec(String(href));
    if (!m) return { error: 'not a ncdu: link: ' + href };
    if (VERBS.indexOf(m[1]) < 0) return { error: 'unknown ncdu: verb "' + m[1] + '" (known: ' + VERBS.join(', ') + ')' };
    var q = {};
    m[2].split('&').forEach(function (part) {
      if (!part) return;
      var kv = part.split('=');
      q[decodeURIComponent(kv[0])] = decodeURIComponent((kv[1] || '').replace(/\+/g, ' '));
    });
    return { verb: m[1], args: q };
  }

  function dispatch(href, handlers, toast) {
    var p = parseLink(href);
    if (p.error) { if (toast) toast(p.error, true); return false; }
    var h = handlers && handlers[p.verb];
    if (typeof h !== 'function') { if (toast) toast('ncdu:' + p.verb + ' is not handled here', true); return false; }
    try { h(p.args); return true; } catch (e) { if (toast) toast(e.message, true); return false; }
  }

  // '{{row.path}}' templates inside block actions
  function template(str, row) {
    return String(str == null ? '' : str).replace(/\{\{\s*row\.([A-Za-z0-9_]+)\s*\}\}/g, function (_, f) {
      if (!row) return '';
      return row[f] == null ? '' : String(row[f]);
    });
  }

  function templateFields(str) {
    var out = [], m, re = /\{\{\s*row\.([A-Za-z0-9_]+)\s*\}\}/g;
    while ((m = re.exec(String(str || '')))) out.push(m[1]);
    return out;
  }

  return { render: render, inline: inline, esc: esc, parseLink: parseLink, dispatch: dispatch, template: template, templateFields: templateFields, VERBS: VERBS };
});
