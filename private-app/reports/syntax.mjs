import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import yaml from 'highlight.js/lib/languages/yaml';
import { format } from 'prettier/standalone';
import babel from 'prettier/plugins/babel';
import estree from 'prettier/plugins/estree';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('yaml', yaml);

// The caller owns execution and copying. This renderer only updates a pre.
window.NCDU.highlight = async function (node, source, language) {
  function paint(text) {
    try {
      node.innerHTML = hljs.highlight(text, { language }).value;
    } catch {
      node.textContent = text;
    }
  }
  paint(source);
  if (language !== 'javascript' || !source) return;
  try {
    const pretty = await format(source, {
      parser: 'babel',
      plugins: [babel, estree],
      singleQuote: true,
    });
    if (node.raw === source) paint(pretty.trimEnd());
  } catch {
    // A partial tool input or invalid expression is still useful to review.
  }
};
