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

function panel(source, incomplete = false) {
  const title = titleOf(source);
  const body = paper(source);
  const status = h('span.muted', { role: 'status' });
  const buttons = h('div.report-actions');
  const hasGraphs = !!body.querySelector('pre > code.language-mermaid');
  if (hasGraphs) status.textContent = 'Rendering figures…';
  const ready = illustrate(body, N.spec).then(() => {
    if (hasGraphs) status.textContent = '';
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
    body,
  ]);
}

N.reports = { panel };
