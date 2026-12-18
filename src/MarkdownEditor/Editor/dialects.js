import { t } from './i18n.js';

// Profiles declare a tested editable subset; they do not stand in for the target application's renderer.
export const mkdocsOptions = ['tables', 'footnotes', 'definitions', 'attributes', 'abbreviations', 'admonitions', 'math', 'mermaid'];
export const profiles = [
  { id: 'gfm', name: 'GitHub Flavored Markdown', gfm: true, extensions: ['tables', 'tasks', 'strikethrough', 'autolinks'] },
  { id: 'commonmark', name: 'CommonMark', gfm: false, extensions: [] },
  { id: 'gitlab', name: 'GitLab Flavored Markdown', gfm: true, extensions: ['tables', 'tasks', 'strikethrough', 'autolinks', 'footnotes', 'callouts', 'math', 'mermaid', 'gitlab-references'] },
  { id: 'php-extra', name: 'PHP Markdown Extra', gfm: true, extensions: ['tables', 'footnotes', 'definitions', 'attributes', 'abbreviations'] },
  { id: 'kramdown', name: 'kramdown / Jekyll', gfm: true, extensions: ['tables', 'front-matter', 'footnotes', 'definitions', 'attributes', 'abbreviations', 'math', 'advanced-tables'] },
  { id: 'mkdocs', name: 'Python-Markdown / MkDocs', gfm: true, extensions: ['front-matter'], defaults: ['tables', 'footnotes', 'definitions', 'attributes', 'admonitions'] },
  { id: 'obsidian', name: 'Obsidian', gfm: true, extensions: ['tables', 'tasks', 'strikethrough', 'autolinks', 'front-matter', 'footnotes', 'callouts', 'math', 'mermaid', 'wikilinks', 'comments', 'block-references', 'highlight'] }
];
export const featureNames = {
  tables: 'Pipe tables', tasks: 'Task lists', strikethrough: 'Strikethrough', autolinks: 'Automatic links',
  'front-matter': 'YAML / TOML front matter', footnotes: 'Footnotes', definitions: 'Definition lists',
  attributes: 'Attributes and IDs', abbreviations: 'Abbreviations', callouts: 'Alerts / callouts',
  admonitions: 'Admonitions', math: 'Mathematics', mermaid: 'Mermaid diagrams',
  'advanced-tables': 'Extended tables / captions', wikilinks: 'Wiki links / embeds', comments: 'Obsidian comments',
  'block-references': 'Block references', 'gitlab-references': 'GitLab references', highlight: 'Highlighted text'
};
export const editableFeatures = new Set(['tables', 'tasks', 'strikethrough', 'autolinks']);

export function normalizeProfile(value = { id: 'gfm' }) {
  if (typeof value === 'string') value = { id: value };
  const profile = profiles.find(profile => profile.id === value?.id);
  if (!profile) throw new Error(t('Unknown document profile.'));
  const extensions = profile.id === 'mkdocs' ? value.extensions ?? profile.defaults : [];
  if (!Array.isArray(extensions) || extensions.some(extension => !mkdocsOptions.includes(extension))) throw new Error(t('Invalid document profile options.'));
  return { id: profile.id, extensions: [...new Set(extensions)].sort() };
}
export function profileDefinition(selection) { return profiles.find(profile => profile.id === normalizeProfile(selection).id); }
export function profileSupports(selection, feature) {
  const normalized = normalizeProfile(selection);
  return profileDefinition(normalized).extensions.includes(feature) || (normalized.id === 'mkdocs' && normalized.extensions.includes(feature));
}

function inlineFindings(text) {
  // Literal code, escaped punctuation, link destinations, and HTML attributes are not extension evidence.
  const withoutCode = text.replace(/(`+)[\s\S]*?\1/g, '');
  const clean = withoutCode.replace(/\\[\s\S]/g, '').replace(/<[^>]*>/g, '').replace(/\]\([^\n]*?\)/g, ']');
  const findings = [];
  const add = (feature, pattern) => { if (pattern.test(clean)) findings.push(feature); };
  add('wikilinks', /!?\[\[[^\]\n]+\]\]/);
  add('footnotes', /\[\^[^\]\n]+\]/);
  add('attributes', /\{(?::\s*|(?=[#.]))[^}\n]+\}/);
  add('math', /\$\$|\$(?=\S)[^$\n]*?\S\$(?!\d)/);
  const escapedMath = withoutCode.replace(/\\\\/g, '').replace(/\\\[\\\[[^\n]*?\\\]\\\]/g, '');
  if (/(^|[^\\])\$`[^`\n]+`\$/.test(text) || /\\\([^]*?\\\)|\\\[[^]*?\\\]/.test(escapedMath)) findings.push('math');
  add('comments', /%%/);
  add('block-references', /(?:^|\s)\^[\w-]+(?:\s|$)/);
  add('gitlab-references', /(?:^|[\s(])(?:[\w./-]+)?[!&]\d+\b/);
  add('highlight', /==(?=\S)[^=\n]+==/);
  return [...new Set(findings)];
}

export function scanExtensions(source) {
  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = []; let offset = 0;
  for (const value of normalized.match(/[^\n]*\n|[^\n]+$/g) ?? []) { lines.push({ text: value.replace(/\n$/, ''), start: offset, end: offset + value.length }); offset += value.length; }
  const regions = [], findings = [], fencedLines = new Set();
  function add(feature, first, last = first, block = true) {
    const finding = { feature, start: lines[first].start, end: lines[last].end, line: first + 1, lastLine: last + 1 };
    findings.push(finding); if (block) regions.push(finding);
  }
  function indentedEnd(first, minimum = 4) {
    let last = first;
    const continuation = new RegExp('^(?: {' + minimum + '}|\\t)');
    for (let j = first + 1; j < lines.length; j++) {
      if (continuation.test(lines[j].text)) last = j;
      else if (!lines[j].text.trim()) {
        let next = j + 1; while (next < lines.length && !lines[next].text.trim()) next++;
        if (next < lines.length && continuation.test(lines[next].text)) { last = next; j = next; } else break;
      } else break;
    }
    return last;
  }
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].text;
    if (i === 0 && /^(?:\uFEFF)?(?:---|\+\+\+)\s*$/.test(text)) {
      const marker = text.replace(/^\uFEFF/, '').trim();
      const content = lines.slice(1).find(line => line.text.trim() && !/^\s*#/.test(line.text))?.text ?? '';
      if (/^\s*[\w'"-]+\s*[:=]/.test(content)) {
        let end = i + 1; while (end < lines.length && !(lines[end].text.trim() === marker || (marker === '---' && lines[end].text.trim() === '...'))) end++;
        add('front-matter', i, Math.min(end, lines.length - 1)); i = end; continue;
      }
    }
    const fence = text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      const closing = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      let end = i + 1; while (end < lines.length && !closing.test(lines[end].text)) end++;
      end = Math.min(end, lines.length - 1);
      for (let line = i; line <= end; line++) fencedLines.add(line);
      const info = fence[2].trim();
      const feature = /^(?:mermaid\b|\{[.]mermaid\})/.test(info) ? 'mermaid' : /^(?:math|latex|tex)\b/.test(info) ? 'math' : /\{[^}]+\}/.test(info) ? 'attributes' : null;
      if (feature) add(feature, i, end);
      i = end; continue;
    }
    if (/^ {0,3}\[\^[^\]]+\]:/.test(text)) { const end = indentedEnd(i, 1); add('footnotes', i, end); i = end; continue; }
    if (/^ {0,3}\*\[[^\]]+\]:/.test(text)) { add('abbreviations', i); continue; }
    if (/^ {0,3}(?:!!!|\?\?\?)[+\-]?(?:\s|$)/.test(text)) { const end = indentedEnd(i); add('admonitions', i, end); i = end; continue; }
    if (/^ {0,3}>\s*\[![\w-]+\]/i.test(text)) {
      let end = i; while (end + 1 < lines.length && /^ {0,3}>/.test(lines[end + 1].text)) end++;
      add('callouts', i, end); i = end; continue;
    }
    if (/^ {0,3}\$\$\s*$/.test(text) || /^ {0,3}\\\[\s*$/.test(text)) {
      const close = text.trim() === '$$' ? '$$' : '\\]';
      let end = i + 1; while (end < lines.length && lines[end].text.trim() !== close) end++;
      add('math', i, Math.min(end, lines.length - 1)); i = end; continue;
    }
    if (/^ {0,3}%%/.test(text)) {
      let end = i;
      if (!/%%/.test(text.slice(text.indexOf('%%') + 2))) { end++; while (end < lines.length && !lines[end].text.includes('%%')) end++; }
      add('comments', i, Math.min(end, lines.length - 1)); i = end; continue;
    }
    if (/^ {0,3}(?::|~)\s+\S/.test(text) && i > 0 && (lines[i - 1].text.trim() || (i > 1 && lines[i - 2].text.trim()))) {
      let first = i - 1; if (!lines[first].text.trim()) first--;
      while (first > 0 && lines[first - 1].text.trim()) first--;
      let end = indentedEnd(i);
      while (end + 1 < lines.length && /^ {0,3}(?::|~)\s+\S/.test(lines[end + 1].text)) end = indentedEnd(end + 1);
      add('definitions', first, end); i = end; continue;
    }
    if (/^ {0,3}\{(?::|[#.])[^}]+\}\s*$/.test(text)) {
      let first = i; if (i > 0 && lines[i - 1].text.trim()) { first--; while (first > 0 && lines[first - 1].text.trim()) first--; }
      add('attributes', first, i); continue;
    }
    if (/^ {0,3}\+(?:[-=]+\+){2,}\s*$/.test(text) || (/^ {0,3}(?:[-=]{3,} {2,})+[-=]{3,}\s*$/.test(text) && i > 0 && /\S {2,}\S/.test(lines[i - 1].text))) {
      let first = i; if (i > 0 && /\S {2,}\S/.test(lines[i - 1].text)) first--;
      let end = i; while (end + 1 < lines.length && lines[end + 1].text.trim()) end++;
      add('advanced-tables', first, end); i = end; continue;
    }
    if (/^ {0,3}(?:Table:\s+|\[[^\]]+\]\s*$)/.test(text) && ((i > 0 && /^\s*\|/.test(lines[i - 1].text)) || (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1].text)))) {
      let first = i, end = i;
      while (first > 0 && /^\s*\|/.test(lines[first - 1].text)) first--;
      while (end + 1 < lines.length && /^\s*\|/.test(lines[end + 1].text)) end++;
      add('advanced-tables', first, end); i = end; continue;
    }
    if (/^(?: {4}|\t)/.test(text)) continue;
    for (const feature of inlineFindings(text)) add(feature, i, i, false);
  }
  // Table continuations, spanning cells, body/footer separators, and detached captions have
  // dialect-specific semantics that the shared single-line pipe-table editor cannot reproduce.
  for (let i = 0; i + 1 < lines.length; i++) {
    if (fencedLines.has(i) || /^(?: {4}|\t)/.test(lines[i].text)) continue;
    const delimiter = lines[i + 1].text;
    if (!lines[i].text.includes('|') || !delimiter.includes('|') || !delimiter.includes('-') || /[^|:\-\s]/.test(delimiter)) continue;
    let end = i + 1;
    while (end + 1 < lines.length && lines[end + 1].text.trim() && lines[end + 1].text.includes('|')) end++;
    const special = lines.slice(i, end + 1).some(line => /\|\||\\\s*$|\|\s*(?:=+|\^\^)\s*\|/.test(line.text));
    let caption = end + 1; if (!lines[caption]?.text.trim()) caption++;
    if (lines[caption] && /^ {0,3}(?:Table:\s+|\[[^\]]+\]\s*$)/.test(lines[caption].text)) { add('advanced-tables', i, caption); i = caption; }
    else if (special) { add('advanced-tables', i, end); i = end; }
  }
  // Overlapping source constructs are protected as one slice without altering any source character.
  const merged = [];
  for (const region of regions.sort((a, b) => a.start - b.start || b.end - a.end)) {
    const previous = merged.at(-1);
    if (previous && region.start < previous.end) { previous.end = Math.max(previous.end, region.end); previous.features = [...new Set([...previous.features, region.feature])]; }
    else merged.push({ ...region, features: [region.feature] });
  }
  return { source: normalized, regions: merged, findings };
}

export function tokenFeatures(token) {
  const features = new Set();
  function visit(token) {
    if (token.type === 'code') return;
    if (token.type === 'table') features.add('tables');
    if (token.type === 'del') features.add('strikethrough');
    if (token.type === 'list' && token.items.some(item => item.task)) features.add('tasks');
    if (token.type === 'link' && !/^[\[<]/.test(token.raw)) features.add('autolinks');
    for (const child of token.tokens ?? []) visit(child);
    for (const item of token.items ?? []) for (const child of item.tokens ?? []) visit(child);
    for (const cell of [...(token.header ?? []), ...(token.rows?.flat() ?? [])]) for (const child of cell.tokens ?? []) visit(child);
  }
  visit(token); return [...features];
}

export function compatibilityReport(source, selection = { id: 'gfm' }, tokens = []) {
  const config = normalizeProfile(selection); const scan = scanExtensions(source);
  const findings = [...scan.findings];
  const starts = new Map();
  for (const finding of findings) { if (!starts.has(finding.feature)) starts.set(finding.feature, []); starts.get(finding.feature).push(finding.start); }
  for (const values of starts.values()) values.sort((a, b) => a - b);
  function alreadyDetected(feature, first, last) {
    const values = starts.get(feature) ?? []; let low = 0, high = values.length;
    while (low < high) { const middle = (low + high) >>> 1; if (values[middle] < first) low = middle + 1; else high = middle; }
    return low < values.length && values[low] < last;
  }
  let offset = 0, line = 1;
  for (const token of tokens) {
    for (const feature of new Set([...tokenFeatures(token), ...(token.extensions ?? [])])) if (!alreadyDetected(feature, offset, offset + token.raw.length)) findings.push({ feature, line, start: offset, end: offset + token.raw.length });
    const raw = token.originalRaw ?? token.raw;
    offset += token.raw.length; line += (raw.match(/\r\n?|\n/g) ?? []).length;
  }
  const features = [...new Set(findings.map(finding => finding.feature))].map(feature => ({
    feature, name: featureNames[feature], enabled: profileSupports(config, feature),
    editable: editableFeatures.has(feature) && profileSupports(config, feature),
    lines: [...new Set(findings.filter(finding => finding.feature === feature).map(finding => finding.line))]
  }));
  const extended = features.filter(feature => !editableFeatures.has(feature.feature));
  const scores = profiles.filter(profile => profile.id !== 'commonmark').map(profile => ({ id: profile.id, score: extended.filter(feature => profileSupports({ id: profile.id }, feature.feature)).length }));
  const highest = Math.max(0, ...scores.map(score => score.score));
  return { profile: config, features, suggestions: highest ? scores.filter(score => score.score === highest).map(score => score.id) : [], sourceOnly: features.filter(feature => !feature.editable).length };
}
