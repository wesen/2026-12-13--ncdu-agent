// No DOM, actor, Slop capabilities or generated JavaScript in this worker.
import { renderMermaidSVG } from 'beautiful-mermaid';

globalThis.onmessage = ({ data: source }) => {
  try {
    if (
      !/^(?:flowchart|graph|sequenceDiagram|xychart-beta)\b/.test(source) ||
      /%%\{|^\s*(?:click|style|classDef|linkStyle|---)\b|(?:url\s*\(|https?:|javascript:|data:|<\s*[a-z!])/im.test(
        source,
      )
    ) {
      throw Error(
        'Use a plain flowchart, sequenceDiagram or xychart-beta without styles, links or HTML.',
      );
    }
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
    globalThis.postMessage({ svg });
  } catch (error) {
    globalThis.postMessage({ error: error.message || 'Invalid diagram' });
  }
};
