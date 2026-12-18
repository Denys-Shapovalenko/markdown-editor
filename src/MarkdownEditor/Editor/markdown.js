import { t } from './i18n.js';
import { Marked } from './vendor/marked.js';
import { normalizeProfile, profileSupports, scanExtensions, tokenFeatures, featureNames } from './dialects.js';
import { stripMermaidPreviews } from './mermaid-source.js';

const inlineTypes = new Set(['text', 'escape', 'strong', 'em', 'del', 'br', 'codespan', 'link', 'image']);
const labels = { code: t('Code'), blockquote: t('Quote'), html: 'HTML', hr: t('Horizontal rule'), def: t('Link definition'), list: t('Complex list'), paragraph: t('Paragraph with unsupported markup'), table: t('Complex table') };
const cellBreak = /^<br\s*\/?>$/i;
export function inlineSupported(tokens = [], cell = false) {
  return tokens.every(t => (inlineTypes.has(t.type) || (cell && t.type === 'html' && cellBreak.test(t.raw))) && (!['link', 'image'].includes(t.type) || safeUrl(t.href, t.type === 'image')) && (!t.tokens || inlineSupported(t.tokens, cell)));
}
export function htmlOf(node, inner = false) {
  const clone = node.cloneNode(true);
  stripMermaidPreviews(clone);
  // Browsers and screenshot tools can leave empty style attributes after restoring presentation.
  for (const element of [clone, ...clone.querySelectorAll('[style]')])
    if (element.nodeType === 1 && element.hasAttribute('style') && !element.getAttribute('style').trim()) element.removeAttribute('style');
  const selectedCells = [...clone.querySelectorAll('.cell-selected, .active-block')];
  if (clone.nodeType === 1 && clone.matches('.cell-selected, .active-block')) selectedCells.unshift(clone);
  for (const selected of selectedCells) {
    selected.classList.remove('cell-selected', 'active-block');
    if (!selected.className) selected.removeAttribute('class');
  }
  for (const img of clone.querySelectorAll('img[data-src]')) if (/^https?:/i.test(img.dataset.src)) img.removeAttribute('src');
  return inner ? clone.innerHTML : clone.outerHTML;
}
export function blockSupported(token) {
  if (['paragraph', 'heading', 'text'].includes(token.type)) return inlineSupported(token.tokens);
  if (['code', 'hr'].includes(token.type)) return true;
  if (token.type === 'blockquote') return !token.raw.includes('\t') && token.tokens.every(t => t.type === 'space' || blockSupported(t));
  if (token.type === 'list') return !token.raw.includes('\t') && token.items.every(item => item.tokens.every(t => ['space', 'checkbox'].includes(t.type) || blockSupported(t)));
  if (token.type === 'table') return [...token.header, ...token.rows.flat()].every(c => inlineSupported(c.tokens, true));
  return false;
}

export function tokenize(source, selection = { id: 'gfm' }) {
  const config = normalizeProfile(selection);
  const normalized = source.replace(/\r\n?/g, '\n');
  const scan = scanExtensions(normalized);
  const findings = [...scan.findings].sort((a, b) => a.start - b.start);
  let findingIndex = 0;
  const regions = new Map(scan.regions.map(region => [region.start, region]));
  // Recognize the same superset in every profile, protecting constructs outside its editable subset.
  const parser = new Marked({ gfm: true, extensions: [{
    name: 'dialect', level: 'block',
    start(rest) {
      if (!normalized.endsWith(rest)) return;
      const offset = normalized.length - rest.length;
      let low = 0, high = scan.regions.length;
      while (low < high) { const middle = (low + high) >>> 1; if (scan.regions[middle].start < offset) low = middle + 1; else high = middle; }
      const next = scan.regions[low];
      if (next) return next.start - offset;
    },
    tokenizer(rest) {
      if (!normalized.endsWith(rest)) return;
      const offset = normalized.length - rest.length, region = regions.get(offset);
      if (region) return { type: 'dialect', raw: rest.slice(0, region.end - offset) };
    }
  }] });
  const tokens = parser.lexer(normalized);
  // Refuse partial interpretation if a lexer ever skips or normalizes source characters.
  if (tokens.map(t => t.raw).join('') !== normalized) return [{ type: 'unknown', raw: source, supported: false }];
  const offsets = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\r' && source[i + 1] === '\n') i++;
    offsets.push(i + 1);
  }
  let cursor = 0;
  return tokens.map(token => {
    const start = cursor;
    cursor += token.raw.length;
    while (findingIndex < findings.length && findings[findingIndex].end <= start) findingIndex++;
    const extensions = [];
    for (let index = findingIndex; index < findings.length && findings[index].start < cursor; index++) if (findings[index].end > start) extensions.push(findings[index].feature);
    function nestedExtensions(token) {
      if (token.type === 'blockquote' && token.text) extensions.push(...scanExtensions(token.text).findings.map(finding => finding.feature));
      for (const item of token.items ?? []) if (item.text) extensions.push(...scanExtensions(item.text).findings.map(finding => finding.feature));
      for (const child of token.tokens ?? []) nestedExtensions(child);
      for (const item of token.items ?? []) for (const child of item.tokens ?? []) nestedExtensions(child);
    }
    nestedExtensions(token);
    const disabled = tokenFeatures(token).filter(feature => !profileSupports(config, feature));
    return { ...token, originalRaw: source.slice(offsets[start], offsets[cursor]), extensions: [...new Set([...extensions, ...disabled])], supported: !extensions.length && !disabled.length && blockSupported(token) };
  });
}

function decodeEntities(text, document) {
  const decoder = document.createElement('textarea');
  // Only character references go through HTML parsing; arbitrary text is never interpreted as HTML.
  return text.replace(/&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]+);/gi, entity => { decoder.innerHTML = entity; return decoder.value; });
}

export function safeUrl(value, image = false) {
  const url = String(value ?? '').trim();
  if (!url || /[\u0000-\u0020\u007f]/.test(url) || url.startsWith('//') || url.startsWith('\\')) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(url) && !(image ? /^https?:/i : /^(https?:|mailto:|tel:)/i).test(url)) return null;
  return url;
}

export function renderInline(tokens, parent, cell = false) {
  const document = parent.ownerDocument;
  for (const token of tokens ?? []) {
    if (token.type === 'text' || token.type === 'escape') {
      const node = document.createTextNode(token.type === 'escape' ? token.text : decodeEntities(token.text, document));
      const originals = JSON.parse(parent.dataset.inlineText ?? '{}');
      originals[parent.childNodes.length] = [node.data, token.raw]; parent.dataset.inlineText = JSON.stringify(originals);
      parent.append(node);
    }
    else if (token.type === 'br' || (cell && token.type === 'html' && cellBreak.test(token.raw))) parent.append(document.createElement('br'));
    else if (token.type === 'codespan') { const code = document.createElement('code'); code.textContent = token.text; rememberInline(token, code); parent.append(code); }
    else if (token.type === 'link') {
      const a = document.createElement('a'); a.setAttribute('href', safeUrl(token.href) ?? '#');
      if (token.title) a.title = token.title;
      renderInline(token.tokens, a, cell); rememberInline(token, a); parent.append(a);
    } else if (token.type === 'image') {
      const img = document.createElement('img');
      const alternative = document.createElement('span'); renderInline(token.tokens, alternative, cell);
      for (const nested of alternative.querySelectorAll('img')) nested.replaceWith(document.createTextNode(nested.alt));
      img.alt = token.tokens ? alternative.textContent : decodeEntities(token.text ?? '', document);
      if (token.title) img.title = token.title;
      const url = safeUrl(token.href, true);
      if (url) { img.dataset.src = url; if (!/^https?:/i.test(url)) img.src = url; }
      rememberInline(token, img); parent.append(img);
    }
    else {
      const element = document.createElement({ strong: 'strong', em: 'em', del: 's' }[token.type]);
      renderInline(token.tokens, element, cell); rememberInline(token, element); parent.append(element);
    }
  }
}

function inlineSignature(element) {
  return JSON.stringify(element.tagName === 'IMG'
    ? [element.dataset.src, element.alt, element.getAttribute('title')]
    : [element.getAttribute('href'), element.getAttribute('title'), element.innerHTML]);
}
function rememberInline(token, element) {
  // Keep reference syntax, autolinks, and nested delimiters when only surrounding text changes.
  element.dataset.inlineRaw = token.raw;
  element.dataset.inlineSignature = inlineSignature(element);
}

export function renderBlock(token, document) {
  let block;
  if (['paragraph', 'heading', 'text'].includes(token.type)) {
    block = document.createElement(token.type === 'heading' ? `h${token.depth}` : 'p');
    renderInline(token.tokens, block);
  } else if (token.type === 'list') {
    block = document.createElement(token.ordered ? 'ol' : 'ul');
    if (token.loose) block.dataset.listLoose = 'true';
    if (token.ordered && token.start !== 1) block.start = token.start;
    for (const item of token.items) {
      const li = document.createElement('li');
      const prefix = item.raw.match(/^( {0,3})([*+-]|\d{1,9}[.)])([ \t]*)/);
      if (prefix) li.dataset.listPrefix = JSON.stringify([prefix[1], prefix[2], prefix[3]]);
      if (item.task) {
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.contentEditable = 'false';
        checkbox.setAttribute('aria-label', t('Task completed'));
        if (item.checked) checkbox.setAttribute('checked', '');
        li.append(checkbox);
      }
      for (const child of item.tokens.filter(t => !['space', 'checkbox'].includes(t.type))) {
        if (child.type === 'text') renderInline(child.tokens, li);
        else li.append(renderBlock(child, document));
      }
      if (!li.hasChildNodes()) li.append(document.createElement('br'));
      block.append(li);
    }
  } else if (token.type === 'code') {
    block = document.createElement('pre'); const code = document.createElement('code');
    block.dataset.codeEnding = token.codeBlockStyle === 'indented' ? 'included' : 'implicit';
    code.textContent = token.text; if (token.lang) code.dataset.language = token.lang; block.append(code);
  } else if (token.type === 'hr') block = document.createElement('hr');
  else if (token.type === 'blockquote') {
    block = document.createElement('blockquote');
    for (const child of token.tokens.filter(t => t.type !== 'space')) block.append(renderBlock(child, document));
  } else if (token.type === 'table') {
    block = document.createElement('table');
    const head = block.createTHead().insertRow();
    const body = block.createTBody();
    function addCells(row, cells, heading) {
      cells.forEach((cell, i) => {
        const element = document.createElement(heading ? 'th' : 'td');
        if (token.align[i]) element.style.textAlign = token.align[i];
        renderInline(cell.tokens, element, true);
        cellParagraphs(element);
        if (!element.hasChildNodes()) element.append(document.createElement('br'));
        row.append(element);
      });
    }
    addCells(head, token.header, true);
    token.rows.forEach(row => addCells(body.insertRow(), row, false));
  }
  if (block && block.tagName !== 'HR' && !block.hasChildNodes()) block.append(document.createElement('br'));
  return block;
}

export function escapeText(text) {
  return text.replace(/&/g, '&amp;').replace(/[\\`*{}\[\]#+\-.!_><|~$^%=:?]/g, '\\$&')
    .replace(/\u00a0/g, '&nbsp;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');
}

function wrap(text, marker) {
  if (!text.trim()) return text;
  const [, before, content, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return before + marker + content + marker + after;
}

export function inlineMarkdown(parent, cell = false) {
  const children = [...parent.childNodes];
  const originals = JSON.parse(parent.dataset.inlineText ?? '{}');
  const values = children.map((node, index) => {
    if (node.nodeType === 3) {
      const original = originals[index];
      if (original?.[0] === node.data) return original[1];
      // Chromium inserts NBSP for ordinary typed spaces around inline formatting.
      const text = node.data.replace(/\u00a0/g, (character, offset) => original?.[0]?.[offset] === character ? character : ' ');
      return escapeText(text);
    }
    if (node.nodeType !== 1) return '';
    const tag = node.tagName;
    if (node.dataset.inlineRaw && node.dataset.inlineSignature === inlineSignature(node)) return node.dataset.inlineRaw;
    if (tag === 'INPUT' && node.type === 'checkbox') return '';
    if (tag === 'CODE') {
      const value = node.textContent.replace(/\n/g, ' '); const runs = value.match(/`+/g) ?? [];
      const fence = '`'.repeat(Math.max(0, ...runs.map(s => s.length)) + 1);
      const pad = value.startsWith('`') || value.endsWith('`') || (/^ .* $/.test(value) && value.trim()) ? ' ' : '';
      return fence + pad + value + pad + fence;
    }
    if (tag === 'IMG') {
      const url = safeUrl(node.dataset.src ?? node.getAttribute('src'), true);
      if (!url) throw new Error(t('Invalid image path.'));
      return '![' + escapeText(node.alt) + '](<' + url.replace(/[\\<>]/g, c => encodeURIComponent(c)) + '>' + (node.title ? ' "' + node.title.replace(/["\\]/g, '\\$&') + '"' : '') + ')';
    }
    if (tag === 'BR') return children.length === 1 ? '' : cell ? '<br>' : '  \n';
    const text = inlineMarkdown(node, cell);
    if (tag === 'A') {
      const url = safeUrl(node.getAttribute('href'));
      if (!url) throw new Error(t('Invalid link address.'));
      return '[' + text + '](<' + url.replace(/[\\<>]/g, c => encodeURIComponent(c)) + '>' + (node.title ? ' "' + node.title.replace(/["\\]/g, '\\$&') + '"' : '') + ')';
    }
    if (['B', 'STRONG'].includes(tag)) return wrap(text, /^\*\*|\*\*$/.test(text.trim()) ? '__' : '**');
    if (['I', 'EM'].includes(tag)) return wrap(text, /^\*|\*$/.test(text.trim()) ? '_' : '*');
    if (['S', 'STRIKE', 'DEL'].includes(tag)) return wrap(text, '~~');
    if (tag === 'SPAN') {
      let value = text;
      if (node.style.fontWeight === 'bold' || Number(node.style.fontWeight) >= 600) value = wrap(value, '**');
      if (node.style.fontStyle === 'italic') value = wrap(value, '*');
      if (node.style.textDecorationLine.includes('line-through')) value = wrap(value, '~~');
      return value;
    }
    // Legacy presentational wrapper (color/face/size) added by browser editing or pasted HTML; Markdown has no equivalent.
    if (tag === 'FONT') return text;
    if (['P', 'DIV'].includes(tag)) return text + (cell ? '' : '\n');
    throw new Error(t("Cannot safely save element {0}. The document was not written.", tag));
  });
  const parts = values.map((value, index) => ({ value, block: ['P', 'DIV'].includes(children[index].tagName) })).filter(part => part.value || part.block);
  return parts.map((part, index) => (cell && index > 0 && (part.block || parts[index - 1].block) ? '<br><br>' : '') + part.value).join('');
}

function cellParagraphs(cell) {
  const nodes = [...cell.childNodes];
  if (!nodes.some((node, index) => node.nodeName === 'BR' && nodes[index + 1]?.nodeName === 'BR')) return;
  const originals = JSON.parse(cell.dataset.inlineText ?? '{}'); delete cell.dataset.inlineText;
  let paragraph = cell.ownerDocument.createElement('p');
  function flush() { if (!paragraph.hasChildNodes()) paragraph.append(cell.ownerDocument.createElement('br')); cell.append(paragraph); paragraph = cell.ownerDocument.createElement('p'); }
  cell.replaceChildren();
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.nodeName === 'BR' && nodes[index + 1]?.nodeName === 'BR') { flush(); index++; continue; }
    if (originals[index]) {
      const entries = JSON.parse(paragraph.dataset.inlineText ?? '{}'); entries[paragraph.childNodes.length] = originals[index]; paragraph.dataset.inlineText = JSON.stringify(entries);
    }
    paragraph.append(node);
  }
  flush();
}

export function blockMarkdown(block) {
  if (block.nodeType === 3) return escapeText(block.data);
  const tag = block.tagName;
  if (/^H[1-6]$/.test(tag)) return '#'.repeat(Number(tag[1])) + ' ' + inlineMarkdown(block).replace(/\r\n?|\n/g, '&#10;');
  if (['P', 'DIV'].includes(tag)) return inlineMarkdown(block);
  if (tag === 'HR') return '---';
  if (tag === 'PRE') {
    const code = block.querySelector('code') ?? block;
    const value = code.textContent.replace(/\r\n?/g, '\n');
    const fence = '`'.repeat(Math.max(2, ...(value.match(/`+/g) ?? []).map(s => s.length)) + 1);
    const ending = block.dataset.codeEnding === 'included' && value.endsWith('\n') ? '' : '\n';
    return fence + (code.dataset.language ?? '').replace(/[\r\n`]/g, '') + '\n' + value + ending + fence;
  }
  if (tag === 'BLOCKQUOTE') return [...block.children].map(b => blockMarkdown(b)).join('\n\n').split('\n').map(line => '> ' + line).join('\n');
  if (['UL', 'OL'].includes(tag)) {
    const start = block.hasAttribute('start') ? Number(block.getAttribute('start')) : 1;
    const loose = block.dataset.listLoose === 'true' || [...block.children].some(li => li.querySelector(':scope > p'));
    return [...block.children].map((li, i) => {
      if (li.tagName !== 'LI') throw new Error(t('Invalid list item.'));
      const originalPrefix = JSON.parse(li.dataset.listPrefix ?? 'null');
      const marker = tag === 'OL' ? start + i + (originalPrefix?.[1]?.match(/[.)]$/)?.[0] ?? '.') : /^[*+-]$/.test(originalPrefix?.[1]) ? originalPrefix[1] : '-';
      const spacing = (originalPrefix?.[2]?.length ?? 0) > 4 && li.firstElementChild?.tagName === 'PRE' ? ' ' : originalPrefix?.[2] || ' ';
      const prefix = (originalPrefix?.[0] ?? '') + marker + spacing;
      const clone = li.cloneNode(true); const checkbox = clone.querySelector(':scope > input[type=checkbox]');
      const task = checkbox ? (checkbox.hasAttribute('checked') ? '[x] ' : '[ ] ') : ''; checkbox?.remove();
      const parts = []; let inline = clone.ownerDocument.createElement('span');
      const flush = () => { if (inline.hasChildNodes()) { parts.push({ text: inlineMarkdown(inline), tag: 'INLINE' }); inline = clone.ownerDocument.createElement('span'); } };
      for (const child of [...clone.childNodes]) {
        if (['UL', 'OL', 'P', 'DIV', 'PRE', 'BLOCKQUOTE', 'HR', 'TABLE'].includes(child.tagName) || /^H[1-6]$/.test(child.tagName)) { flush(); parts.push({ text: child.tagName === 'HR' ? marker === '*' ? '---' : '***' : blockMarkdown(child), tag: child.tagName }); }
        else inline.append(child);
      }
      flush();
      const content = parts.map((part, index) => {
        const previous = parts[index - 1];
        const separator = !previous ? '' : ['P', 'DIV'].includes(part.tag) || ['P', 'DIV'].includes(previous.tag) || (previous.tag === 'BLOCKQUOTE' && part.tag === 'INLINE') ? '\n\n' : '\n';
        return separator + part.text;
      }).join('');
      return prefix + (task + content).replace(/\n/g, '\n' + ' '.repeat(prefix.length));
    }).join(loose ? '\n\n' : '\n');
  }
  if (tag === 'TABLE') {
    const rows = [...block.rows];
    if (!rows.length || !rows[0].cells.length) throw new Error(t('The table has no header.'));
    const width = rows[0].cells.length;
    if (rows.some(row => row.cells.length !== width)) throw new Error(t('Table rows have different cell counts.'));
    const row = r => '| ' + [...r.cells].map(c => inlineMarkdown(c, true).replace(/\n/g, ' ').replace(/(\\*)\|/g, (_, slashes) => slashes.length % 2 ? slashes + '|' : slashes + '\\|').trim()).join(' | ') + ' |';
    const alignment = '| ' + [...rows[0].cells].map(c => ({ left: ':---', center: ':---:', right: '---:' }[c.style.textAlign] ?? '---')).join(' | ') + ' |';
    return [row(rows[0]), alignment, ...rows.slice(1).map(row)].join('\n');
  }
  if (tag === 'BR') return '';
  throw new Error(t("Unsupported structure {0}. The document was not written.", tag));
}

export class MarkdownDocument {
  constructor(editor, selection = { id: 'gfm' }) { this.editor = editor; this.records = new Map(); this.profile = normalizeProfile(selection); this.load(''); }
  load(source, selection = this.profile) {
    this.profile = normalizeProfile(selection);
    const document = this.editor.ownerDocument;
    const fragment = document.createDocumentFragment();
    const records = new Map();
    let counter = 0;
    let gap = '';
    for (const token of tokenize(source, this.profile)) {
      if (token.type === 'space') { gap += token.originalRaw ?? token.raw; continue; }
      const id = `b${++counter}`;
      let block;
      if (token.supported) block = renderBlock(token, document);
      else {
        block = document.createElement('section');
        block.className = 'opaque'; block.contentEditable = 'false';
        block.setAttribute('aria-label', t('Protected Markdown markup'));
        const badge = document.createElement('span'); badge.className = 'opaque-icon'; badge.textContent = '◇';
        const label = document.createElement('span');
        const name = document.createElement('strong'); name.textContent = token.extensions?.length ? token.extensions.map(feature => t(featureNames[feature])).join(', ') : labels[token.type] ?? t('Unsupported markup');
        const detail = document.createElement('small'); detail.textContent = t('Protected block · saved unchanged');
        label.append(name, detail); block.append(badge, label);
        block.title = (token.originalRaw ?? token.raw).replace(/\r\n?/g, '\n');
      }
      block.dataset.sourceId = id;
      records.set(id, { raw: token.originalRaw ?? token.raw, before: gap, previous: counter > 1 ? `b${counter - 1}` : null, html: htmlOf(block), opaque: !token.supported });
      gap = '';
      fragment.append(block);
    }
    // A trailing paragraph allows typing after a protected block or table.
    if (!fragment.lastChild || ['SECTION', 'TABLE'].includes(fragment.lastChild.tagName)) {
      const p = document.createElement('p'); p.append(document.createElement('br')); fragment.append(p);
    }
    this.editor.replaceChildren(fragment);
    this.records = records; this.source = source; this.savedSource = source;
    this.trailing = gap;
    this.newline = source.includes('\r\n') ? '\r\n' : source.includes('\r') ? '\r' : '\n';
    this.baseline = htmlOf(this.editor, true);
    return { protectedBlocks: [...records.values()].filter(r => r.opaque).length };
  }
  get dirty() { try { return this.export() !== this.savedSource; } catch { return true; } }
  snapshot() {
    // HTML parsing merges adjacent Text nodes. Inline source metadata addresses their
    // original child indices, so retain the boundaries as part of every snapshot.
    const textRuns = [];
    [this.editor, ...this.editor.querySelectorAll('*')].filter(parent => !parent.closest('[data-mermaid-preview]')).forEach((parent, parentIndex) => {
      let index = 0;
      for (let node = parent.firstChild; node;) {
        if (node.nodeType === 1 && node.hasAttribute('data-mermaid-preview')) { node = node.nextSibling; continue; }
        if (node.nodeType !== 3) { node = node.nextSibling; index++; continue; }
        const lengths = [];
        while (node?.nodeType === 3) { lengths.push(node.length); node = node.nextSibling; }
        if (lengths.length > 1 || lengths[0] === 0) textRuns.push({ parentIndex, index, lengths });
        if (lengths.some(length => length > 0)) index++;
      }
    });
    return { html: htmlOf(this.editor, true), textRuns, records: [...this.records], source: this.source, newline: this.newline, baseline: this.baseline, trailing: this.trailing, profile: this.profile };
  }
  restore(state) {
    this.profile = normalizeProfile(state.profile ?? 'gfm');
    this.editor.innerHTML = state.html; this.records = new Map(state.records); this.source = state.source; this.newline = state.newline; this.baseline = state.baseline; this.trailing = state.trailing ?? '';
    const parents = [this.editor, ...this.editor.querySelectorAll('*')];
    for (const run of [...(state.textRuns ?? [])].reverse()) {
      const parent = parents[run.parentIndex];
      let node = parent.childNodes[run.index];
      if (!run.lengths.some(length => length > 0)) { const empty = this.editor.ownerDocument.createTextNode(''); parent.insertBefore(empty, node ?? null); node = empty; }
      for (const length of run.lengths.slice(0, -1)) node = node.splitText(length);
    }
  }
  replaceSource(source, selection = this.profile) { const saved = this.savedSource; const info = this.load(source, selection); this.savedSource = saved; return info; }
  markSaved() {
    this.source = this.export();
    this.savedSource = this.source;
    this.baseline = htmlOf(this.editor, true);
  }
  export() {
    const seen = new Set();
    for (const block of this.editor.querySelectorAll('[data-source-id]')) {
      const id = block.dataset.sourceId;
      if (seen.has(id) && this.records.get(id)?.opaque) throw new Error(t('A protected block was duplicated. Saving has stopped.'));
      seen.add(id);
    }
    for (const [id, record] of this.records) {
      if (!record.opaque) continue;
      const block = [...this.editor.children].find(b => b.dataset.sourceId === id);
      if (!block || htmlOf(block) !== record.html) throw new Error(t('A protected block was changed or removed. Saving has stopped to prevent markup loss.'));
    }
    if (htmlOf(this.editor, true) === this.baseline) return this.source;
    let output = '';
    let lastRecord = null;
    let lastUnchanged = false;
    const finalId = [...this.records.keys()].at(-1);
    if (!this.records.size) output = this.trailing;
    for (const block of this.editor.childNodes) {
      const record = this.records.get(block.dataset?.sourceId);
      const unchanged = record && htmlOf(block) === record.html;
      const text = unchanged ? record.raw : blockMarkdown(block).replace(/\r\n?/g, '\n').replace(/\n/g, this.newline);
      if (!text) continue;
      const originalBoundary = unchanged && (lastRecord ? lastUnchanged && record.previous === lastRecord : !output);
      if (record?.before) output += record.before;
      else if (lastRecord && lastRecord === finalId) output += this.trailing;
      if (output && !originalBoundary) {
        const normalized = output.replace(/\r\n?/g, '\n');
        if (!normalized.endsWith('\n')) output += this.newline + this.newline;
        else if (!normalized.endsWith('\n\n')) output += this.newline;
      }
      output += text;
      lastRecord = block.dataset?.sourceId;
      lastUnchanged = unchanged;
    }
    if (lastRecord && lastRecord === finalId) output += this.trailing;
    if (output && !/[\r\n]$/.test(output)) output += this.newline;
    return output;
  }
}
