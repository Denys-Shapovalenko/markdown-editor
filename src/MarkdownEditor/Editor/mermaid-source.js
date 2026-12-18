import { Marked } from './vendor/marked.js';

const parser = new Marked();
export function mermaidSource(raw) {
  if (!/^ {0,3}(?:`{3,}|~{3,})(?:mermaid\b|\{\.mermaid\})/i.test(raw)) return null;
  const tokens = parser.lexer(raw.replace(/\r\n?/g, '\n')).filter(token => token.type !== 'space');
  const token = tokens.length === 1 ? tokens[0] : null;
  return token?.type === 'code' && /^(?:mermaid|\{\.mermaid\})(?:\s|$)/i.test(token.lang ?? '') ? token.text : null;
}

export function stripMermaidPreviews(root) {
  for (const preview of root.querySelectorAll('.opaque > [data-mermaid-preview]')) preview.remove();
}
