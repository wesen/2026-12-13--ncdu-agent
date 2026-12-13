// No DOM, actor, Slop capabilities or generated JavaScript in this worker.
import { renderMermaidSVG } from 'beautiful-mermaid';

// The renderer silently ignores a missing series and uses parseFloat on
// each cell. Check the measurements before asking it to lay out the chart.
function checkedChart(source) {
  const categories = source.match(/^\s*x-axis\s+(?:"[^"]*"\s*)?\[([^\]]*)\]/m);
  const series = source.match(/^[ \t]*(?:bar|line)\b.*$/gm) ?? [];
  if (!series.length) throw Error('Include a numeric bar or line series.');
  let count = categories?.[1].split(',').length;
  const values = [];
  for (const line of series) {
    const cells = line
      .match(/^\s*(?:bar|line)\s+\[([^\]]+)\]\s*$/)?.[1]
      .split(',');
    if (
      !cells ||
      cells.some(
        (cell) =>
          !/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cell.trim()) ||
          !Number.isFinite(Number(cell)),
      )
    )
      throw Error('Use finite numbers without units in each series.');
    count ??= cells.length;
    if (cells.length !== count)
      throw Error('Use one value per category for every series.');
    values.push(...cells.map(Number));
  }
  // Automatic scaling can make a small size difference look large. Give
  // nonnegative bar charts a zero baseline, keeping an explicit upper limit.
  if (
    series.some((line) => line.trimStart().startsWith('bar')) &&
    Math.min(...values) >= 0
  ) {
    const axis = source.match(
      /^[ \t]*y-axis(?:[ \t]+("[^"]*"))?(?:[ \t]+(-?[\d.]+)\s*-->\s*(-?[\d.]+))?[ \t]*$/m,
    );
    const max = Math.max(...values);
    if (axis?.[2] !== undefined) {
      if (
        Number(axis[2]) !== 0 ||
        !(Number(axis[3]) >= max && Number(axis[3]) > 0)
      )
        throw Error('Start the bar scale at zero and cover all values.');
    } else {
      // One display unit keeps an all-zero chart from dividing by zero.
      const range =
        'y-axis ' + (axis?.[1] ? axis[1] + ' ' : '') + '0 --> ' + (max || 1);
      source = axis
        ? source.replace(axis[0], () => range)
        : source + '\n' + range;
    }
  }
  return source;
}

globalThis.onmessage = ({ data: source }) => {
  try {
    if (
      !/^(?:flowchart|graph|sequenceDiagram|xychart-beta)\b/.test(source) ||
      /%%\{|^\s*(?:click|style|classDef|linkStyle|---)\b|(?:url\s*\(|https?:|javascript:|\bdata:|<\s*[a-z!])/im.test(
        source,
      )
    ) {
      throw Error(
        'Use a plain flowchart, sequenceDiagram or xychart-beta without styles, links or HTML.',
      );
    }
    if (source.startsWith('xychart-beta')) source = checkedChart(source);
    const svg = renderMermaidSVG(source, {
      font: 'Arial',
      bg: '#ffffff',
      fg: '#18344b',
      accent: '#00796b',
    }).replace(/^\s*@import.*$/gim, '');
    // The package emits its own remote font import. Drop the entire line.
    if (
      /@import|https?:\/\//i.test(
        svg.replaceAll('http://www.w3.org/2000/svg', ''),
      )
    )
      throw Error('External references are disabled.');
    if (/\b(?:NaN|Infinity)\b/.test(svg))
      throw Error('Invalid figure coordinates.');
    globalThis.postMessage({ svg });
  } catch (error) {
    globalThis.postMessage({ error: error.message || 'Invalid diagram' });
  }
};
