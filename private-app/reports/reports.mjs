import './syntax.mjs';
import {
  paper,
  illustrate,
  standalone,
  titleOf,
  basename,
} from './document.mjs';

const N = window.NCDU;
const { h } = N;
let pdfReady;
function loadPdf() {
  if (!pdfReady)
    pdfReady = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'ui/pdf.js';
      script.onload = () => resolve(N.reportPdf);
      script.onerror = () => {
        pdfReady = null;
        reject(Error('PDF renderer unavailable.'));
      };
      document.head.appendChild(script);
    });
  return pdfReady;
}

function panel(source, incomplete = false, compact = false) {
  const title = titleOf(source);
  const body = paper(source);
  const status = h('span.muted', { role: 'status' });
  const buttons = h('div.report-actions');
  const hasGraphs = !!body.querySelector('pre > code.language-mermaid');
  if (hasGraphs) status.textContent = 'Rendering figures…';
  const ready = illustrate(body, N.spec).then(() => {
    if (status.textContent === 'Rendering figures…') status.textContent = '';
  });

  async function save(format) {
    const controls = buttons.querySelectorAll('button');
    for (const b of controls) b.disabled = true;
    try {
      const downloads = await window.claude.use('downloads');
      if (!downloads) throw Error('Downloads unavailable.');
      let data = source;
      if (format !== 'md') {
        await ready;
        if (format === 'pdf') {
          status.textContent = 'Preparing PDF…';
          data = await (await loadPdf())(title, body);
        } else data = standalone(title, body);
      }
      status.textContent = 'Confirm download in Slop…';
      await downloads.save({ filename: basename(title) + '.' + format, data });
      status.textContent = 'Saved ' + format.toUpperCase();
    } catch (error) {
      status.textContent =
        error.code === 'declined'
          ? 'Download cancelled.'
          : 'Could not save file. ' + (error.message || String(error));
    } finally {
      for (const b of controls) b.disabled = false;
    }
  }
  for (const [format, label] of [
    ['md', 'Markdown'],
    ['html', 'HTML'],
    ['pdf', 'PDF'],
  ])
    buttons.append(
      h(
        'button.btn.report-' + format,
        {
          title: 'Download report as ' + label,
          onclick: () => save(format),
        },
        label,
      ),
    );
  return h('section.disk-report', [
    h('div.report-head', [
      h('b', incomplete ? 'Partial report' : 'Report'),
      buttons,
    ]),
    h('div.report-meta', [
      h('span.muted', 'Review private paths before sharing.'),
      status,
    ]),
    compact ? null : body,
    compact
      ? null
      : h('div.report-head', [
          h(
            'button.btn.report-back',
            {
              onclick: () => buttons.querySelector('.report-md').focus(),
            },
            '↑ Report and downloads',
          ),
        ]),
  ]);
}

const instructions = [
  'For a requested written report, gather measured evidence with a few bounded read-only queries. A report is your final Markdown answer. Do not use ui.report, save functions, or live query cards. Use ui.preview only if a tile is also requested.',
  'Start with # Title on its own line. Write one complete document without an enclosing code fence. Include scope, generation and scan coverage, measured file paths with units in a table, findings and prioritized recommendations with verification steps. Distinguish allocated from logical bytes. Explain uncertainties and avoid promising recoverable space.',
  'For charts use fenced mermaid xychart-beta with simple labels and measured numbers in the same order. Give units in the text and supply the numbers in a table. Use a zero baseline and cover all values on the y-axis for bars. Add a plain Mermaid flowchart for decisions. No remote assets, HTML, styles, directives or links. Example syntax only, replace values with measurements:',
  '```mermaid\nxychart-beta\n  x-axis [Cache, Build]\n  y-axis "MiB" 0 --> 8\n  bar [5, 8]\n```',
  '```mermaid\nflowchart TD\n  A[Check ownership] --> B[Verify backups]\n```',
].join('\n');

const draft =
  'Write a Markdown disk usage report starting with # Title. Include scan scope and limitations, a table of the largest files with paths and allocated sizes, a fenced Mermaid xychart-beta bar chart using those measurements, a Mermaid flowchart for deciding what to review, and prioritized recommendations with checks before any cleanup.';

function draftButton(composer) {
  return h(
    'button.btn.write-report',
    {
      title: 'Draft a report request to edit before sending',
      onclick() {
        const previous = composer.value;
        if (!previous.startsWith(draft))
          composer.value =
            draft +
            (previous ? '\n\nAdditional context:\n' + previous : '\n\n');
        composer.focus();
        composer.setSelectionRange(
          composer.value.length,
          composer.value.length,
        );
      },
    },
    'Write report',
  );
}

function isReport(text) {
  return /^\s*#\s+\S/.test(text) || /^ *(?:```|~~~)mermaid\b/m.test(text);
}

function finish(reply, source, partial) {
  if (isReport(source)) N.clear(reply).appendChild(panel(source, partial));
  else
    reply.append(
      h(
        'button.btn.report-answer',
        {
          onclick: (event) =>
            event.currentTarget.replaceWith(panel(source, partial, true)),
          title: 'Download the final reply as a static document',
        },
        'Export answer…',
      ),
    );
}

// This is a projection of the viewer's timeline. Only the dock view name
// is saved in the layout. A report never becomes a shared tile document.
const entries = new Map();
let selected, host, firstReport = true;

function record(meta, turn) {
  const a = turn.answer;
  if (!a || a.status === 'running') return;
  const last = N.threads.finalPart(a);
  const source = last ? last.kind === 'text' && last.text : a.text;
  if (!source || !isReport(source)) return;
  const key = meta.id + ':' + (a.id || turn.round);
  const item = {
    key, thread: meta.id, source, round: turn.round,
    when: a.startedAt || turn.question?.at || Date.parse(meta.updated) || 0,
    ref: N.threads.reference(meta, turn),
    partial: !!(a.error || a.truncated || a.status === 'stopped' || a.status === 'failed'),
  };
  entries.set(key, item);
  return item;
}

function show(key) {
  selected = key;
  N.ui.open('reports');
}

function redraw(mount = false) {
  if (!mount && !host?.isConnected) return;
  const list = Array.from(entries.values()).sort((a,b) => b.when - a.when || b.round - a.round);
  const active = entries.get(selected) || list[0];
  if (!active) {
    N.clear(host).append(h('p.muted','No reports found yet. Write a report in the Agent or reload threads.'));
    return;
  }
  const picker = h('select.report-picker', {
    'aria-label': 'Choose a report',
    onchange: e => { selected = e.target.value; redraw(); },
  }, list.map(r => h('option', {value:r.key,selected:r.key===active.key},
    (r.partial ? 'Partial · ' : '') + titleOf(r.source) + ' · Round ' + r.round +
    (r.when ? ' · ' + new Date(r.when).toLocaleString() : ''))));
  const toolbar = h('div.report-picker-bar', [picker,
    h('button.link', {onclick:()=>N.threads.copy(active.source)}, 'Copy Markdown'),
    h('button.link', {onclick:()=>N.threads.copy(active.ref)}, 'Copy reference'),
  ]);
  const previous = host.querySelector('.report-picker-bar');
  if (previous && host.current === active) {
    previous.replaceWith(toolbar);
    return;
  }
  host.current = active;
  N.clear(host).append(toolbar,h('div.report-ref.muted',active.ref),panel(active.source,active.partial));
  host.parentElement.scrollTop = 0;
}

function index(meta, turns) {
  for (const [key, r] of entries) if (r.thread === meta.id) entries.delete(key);
  turns.forEach((t,i)=>record(meta,{...t,round:i+1}));
  if (firstReport && entries.size) {
    firstReport = false;
    N.ui.offerReports();
  }
  redraw();
}

function retain(ids) {
  for (const [key,r] of entries) if (!ids.has(r.thread)) entries.delete(key);
  redraw();
}

function render(el) {
  host = h('section.view.report-library');
  el.append(host);
  // A saved layout can show Reports before the agent tab has ever mounted.
  N.agent.ensureHistory();
  redraw(true);
}

N.reports = { panel, paper, instructions, draftButton, isReport, finish,
  render, index, retain, record, show };
