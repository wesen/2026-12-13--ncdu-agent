import MarkdownIt from 'markdown-it';
import style from './paper.css';

// Neither chat commands nor model-authored HTML/URLs are active in a report.
// Leave the original Markdown intact for the source file.
const markdown = new MarkdownIt({ html: false, linkify: false }).disable([
  'link',
  'image',
  'autolink',
  'reference',
]);

export function titleOf(source) {
  return source.match(/^#\s+(.+)$/m)?.[1].trim() || 'Disk analysis';
}

export function basename(title) {
  // Restrict the slug to ASCII, then reserve space for both the prefix and extension under Slop's filename cap.
  return (
    'ncdu-' +
    (title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 200 - 'ncdu-.html'.length)
      .replace(/^-|-$/g, '') || 'report')
  );
}

function raster(svg) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(Error('Could not decode this diagram.'));
    image.onload = () => {
      try {
        const w = image.naturalWidth,
          h = image.naturalHeight;
        if (!w || !h) throw Error('Empty diagram.');
        // A4 at 150 dpi, up to two pixels per logical pixel.
        const scale = Math.min(2, 1240 / w, 1754 / h);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const output = document.createElement('img');
        output.src = canvas.toDataURL('image/png');
        output.alt = 'Report figure';
        resolve(output);
      } catch (error) {
        reject(error);
      }
    };
    // SVG is only ever an image resource. Never insert its markup into a document.
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

function draw(worker, source) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error('Diagram layout timed out.')),
      3500,
    );
    worker.onmessage = ({ data }) => {
      clearTimeout(timer);
      if (data.error) reject(Error(data.error));
      else resolve(data.svg);
    };
    worker.onerror = () => {
      clearTimeout(timer);
      reject(Error('Diagram renderer unavailable.'));
    };
    worker.postMessage(source);
  });
}

export function paper(source) {
  const node = document.createElement('article');
  node.className = 'report-paper';
  node.innerHTML = markdown.render(source);
  return node;
}

export async function illustrate(node, limits) {
  let worker;
  try {
    const figures = node.querySelectorAll('pre > code.language-mermaid');
    for (const [index, code] of figures.entries()) {
      const pre = code.parentNode;
      const source = code.textContent.trim();
      try {
        if (index >= limits.MAX_BLOCKS || source.length > limits.MAX_RESULT)
          throw Error('Diagram exceeds the report figure budget.');
        worker ??= new Worker('ui/diagrams.js');
        const svg = await draw(worker, source);
        const img = await raster(svg);
        img.alt = 'Figure ' + (index + 1) + ' · ' + source.split(/\s/)[0];
        pre.replaceWith(img);
      } catch (error) {
        worker?.terminate();
        worker = null;
        const warning = document.createElement('p');
        warning.className = 'figure-warning';
        warning.textContent =
          'Figure ' + (index + 1) + ' shown as source. ' + error.message;
        pre.before(warning);
      }
    }
  } finally {
    worker?.terminate();
  }
}

export function standalone(title, body) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' +
    markdown.utils.escapeHtml(title) +
    '</title><style>' +
    style +
    '</style></head><body>' +
    body.outerHTML +
    '</body></html>'
  );
}
