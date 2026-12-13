// Loaded on the first PDF request. Input is the inert article produced by paper().
import convert from 'html-to-pdfmake';
import pdfMake from 'pdfmake/build/pdfmake';
import fonts from 'pdfmake/build/vfs_fonts';

pdfMake.addVirtualFileSystem(fonts);

function layout(item) {
  if (!item || typeof item !== 'object') return;
  if (Array.isArray(item)) {
    item.forEach(layout);
    return;
  }
  if (item.table) {
    const { body } = item.table;
    item.table.headerRows = 1;
    // Give numeric measurement columns their natural width. Keep at least
    // one flexible column for paths and recommendations.
    const widths = body[0].map((_, i) =>
      body
        .slice(1)
        .every(
          (row) =>
            typeof row[i]?.text === 'string' &&
            /^[0-9., ]+(?:[KMGT]?i?B|%)?$/.test(row[i].text),
        )
        ? 'auto'
        : '*',
    );
    item.table.widths = widths.includes('*') ? widths : widths.fill('*');
    item.layout = 'lightHorizontalLines';
    item.fontSize = 9;
    item.margin = [0, 5, 0, 10];
    layout(body);
  }
  if (item.image) {
    // Leave space for the header and surrounding explanation on A4.
    item.fit = [495, 420];
    item.alignment = 'center';
    item.margin = [0, 8, 0, 12];
  }
  if (['TD', 'PRE', 'CODE'].includes(item.nodeName))
    item.wordBreak = 'break-all';
  for (const key of ['stack', 'ul', 'ol', 'text']) layout(item[key]);
}

window.NCDU.reportPdf = async function (title, article) {
  const content = convert(article.innerHTML, {
    window,
    defaultStyles: {
      h1: { fontSize: 23, bold: true, color: '#18344b', margin: [0, 0, 0, 12] },
      h2: { fontSize: 16, bold: true, color: '#006c61', margin: [0, 10, 0, 6] },
      h3: { fontSize: 13, bold: true, color: '#18344b', margin: [0, 8, 0, 4] },
      th: { fillColor: '#e1f1ee', bold: true },
    },
  });
  // The converter represents whitespace between Markdown blocks as its own
  // paragraph. Removing those spacers preserves the intended heading margins.
  const blocks = content.filter((item) => item.nodeName || item.text?.trim?.());
  layout(blocks);
  return pdfMake
    .createPdf({
      info: { title, creator: 'ncdu-agent' },
      pageSize: 'A4',
      pageMargins: [46, 48, 46, 52],
      defaultStyle: {
        font: 'Roboto',
        fontSize: 10.5,
        lineHeight: 1.28,
        color: '#18344b',
      },
      styles: {
        'html-code': { fontSize: 9 },
        'html-blockquote': { italics: true, color: '#006c61' },
      },
      footer: (page, total) => ({
        columns: [
          { text: 'NCDU   /   DISK ANALYSIS' },
          { text: page + ' / ' + total, alignment: 'right' },
        ],
        fontSize: 8,
        color: '#557089',
        margin: [46, 12, 46, 0],
      }),
      content: blocks,
    })
    .getBlob();
};
