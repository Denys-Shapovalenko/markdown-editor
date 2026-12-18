import { Marked } from './vendor/marked.js';

const parser = new Marked({ gfm: true });
export const pathKey = value => value.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
const blank = value => value.replace(/[^\r\n]/g, ' ');
export function sourceVersion(source) {
  let hash = 2166136261;
  for (let index = 0; index < source.length; index++) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  return `${source.length}:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function resolveLocal(root, from, href, files, wiki = false) {
  if (!href || /^[a-z][a-z\d+.-]*:|^[/\\]{2}/i.test(href)) return null;
  let path, fragment;
  try { const split = href.split('#'); path = decodeURIComponent(split[0].split('?')[0]); fragment = decodeURIComponent(split.slice(1).join('#')); } catch { return null; }
  if (/[<>:"|?*\0]/.test(path)) return null;
  const base = pathKey(root); const source = from.replace(/\\/g, '/');
  if (wiki && !path.includes('/') && path) {
    const name = path.replace(/\.md$/i, '').toLowerCase();
    const matches = files.filter(file => file.path.replace(/\\/g, '/').split('/').at(-1).replace(/\.md$/i, '').toLowerCase() === name);
    if (matches.length === 1) return { path: matches[0].path, fragment };
    if (matches.length > 1) return null;
  }
  const parts = (path ? (path.startsWith('/') ? root + path : source.slice(0, source.lastIndexOf('/') + 1) + path) : source).replace(/\\/g, '/').split('/');
  const normalized = [];
  for (const part of parts) { if (part === '..') normalized.pop(); else if (part && part !== '.') normalized.push(part); }
  let key = pathKey(normalized.join('/'));
  if (wiki && !key.endsWith('.md')) key += '.md';
  if (!key.startsWith(base + '/')) return null;
  const target = files.find(file => pathKey(file.path) === key);
  return target ? { path: target.path, fragment } : null;
}

export function analyzeFile(file) {
  const source = file.markdown; const normalized = source.replace(/\r\n?/g, '\n');
  const positions = new Uint32Array(normalized.length + 1); let normalizedIndex = 0;
  for (let index = 0; index < source.length; index++) { if (source[index] === '\r' && source[index + 1] === '\n') index++; positions[++normalizedIndex] = index + 1; }
  const regions = [];
  // Block code and raw HTML never contribute links or hashtags.
  let cursor = 0;
  for (const token of parser.lexer(normalized)) {
    const raw = token.raw; const start = normalized.indexOf(raw, cursor); cursor = Math.max(cursor, start + raw.length);
    if (['code', 'html'].includes(token.type) && start >= 0) {
      regions.push([positions[start], positions[start + raw.length]]);
    }
  }
  const pieces = []; cursor = 0;
  for (const [first, last] of regions) { pieces.push(source.slice(cursor, first), blank(source.slice(first, last))); cursor = last; }
  pieces.push(source.slice(cursor)); let masked = pieces.join('');
  // Mask inline code and comments without changing offsets into the original document.
  masked = masked.replace(/(`+)([^]*?)\1|<!--[^]*?-->/g, blank);
  const links = []; const maskedNormalized = masked.replace(/\r\n?/g, '\n'); const tokens = parser.lexer(maskedNormalized);
  let linkCursor = 0;
  parser.walkTokens(tokens, token => {
    if (token.type !== 'link') return;
    const index = maskedNormalized.indexOf(token.raw, linkCursor);
    if (index < 0) return;
    linkCursor = index + token.raw.length;
    const offset = positions[index];
    links.push({ href: token.href, offset, length: positions[index + token.raw.length] - offset, wiki: false });
  });
  if (file.profile?.id === 'obsidian') for (const match of masked.matchAll(/(?<!!)\[\[([^\]\n]+)\]\]/g)) {
    const escapes = masked.slice(0, match.index).match(/\\+$/)?.[0].length ?? 0;
    if (!(escapes % 2)) links.push({ href: match[1].split('|')[0], offset: match.index, length: match[0].length, wiki: true });
  }
  const tagSource = masked.replace(/\[[^\]\n]*\]\([^\n]*?\)|\[\[[^\]\n]*\]\]|<[^>]*>/g, blank);
  const tags = [...tagSource.matchAll(/(^|[\s(])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map(match => ({ tag: match[2], offset: match.index + match[1].length, length: match[2].length + 1 }));
  return { ...file, links, tags, version: sourceVersion(source) };
}

export function buildIndex(root, files) {
  const indexed = files.map(analyzeFile);
  for (const file of indexed) for (const link of file.links) link.target = resolveLocal(root, file.path, link.href, indexed, link.wiki);
  return indexed;
}

export function searchFiles(files, query, limit = 200) {
  if (!query) return { results: files.slice(0, limit).map(file => ({ path: file.path, offset: 0, length: 0, line: 1, snippet: '', dirty: file.dirty })), limited: files.length > limit };
  const results = []; const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  for (const file of files) {
    for (const match of file.markdown.matchAll(pattern)) {
      const offset = match.index;
      if (results.length >= limit) return { results, limited: true };
      const start = file.markdown.lastIndexOf('\n', offset - 1) + 1; const end = file.markdown.indexOf('\n', offset);
      results.push({ path: file.path, offset, length: query.length, line: (file.markdown.slice(0, offset).match(/\n/g) ?? []).length + 1, snippet: file.markdown.slice(Math.max(start, offset - 60), Math.min(end < 0 ? file.markdown.length : end, offset + query.length + 100)), dirty: file.dirty });
    }
  }
  return { results, limited: false };
}

export function fragmentOffset(file, fragment) {
  if (!fragment) return 0;
  let offset = 0; const used = new Map();
  for (const line of file.markdown.split(/(?<=\n)/)) {
    const match = /^ {0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/.exec(line.trimEnd());
    if (match) {
      const base = match[1].toLowerCase().replace(/[^\p{L}\p{N}_\-\s]/gu, '').replace(/\s+/g, '-');
      const count = used.get(base) ?? 0; used.set(base, count + 1);
      if ((count ? `${base}-${count}` : base) === fragment.toLowerCase()) return offset;
    }
    offset += line.length;
  }
  return null;
}
