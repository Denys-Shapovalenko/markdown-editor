import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tokenize, escapeText } from '../src/MarkdownEditor/Editor/markdown.js';
import { protectedSourceChanges, sourceDiff } from '../src/MarkdownEditor/Editor/source-review.js';

test('MVP fixture uses editable supported blocks', async () => {
  const source = await readFile(new URL('./fixtures/supported.md', import.meta.url), 'utf8');
  const tokens = tokenize(source).filter(t => t.type !== 'space');
  assert(tokens.length > 10);
  assert(tokens.every(t => t.supported));
});
test('expanded syntax is editable while unknown HTML/definitions remain protected', async () => {
  const source = await readFile(new URL('./fixtures/protected.md', import.meta.url), 'utf8');
  const tokens = tokenize(source);
  assert.equal(tokens.map(t => t.originalRaw ?? t.raw).join(''), source);
  assert(tokens.filter(t => !t.supported && t.type !== 'space').length >= 1);
  assert.equal(tokens.find(t => t.type === 'list').supported, true);
  assert.equal(tokens.find(t => t.type === 'html').supported, false);
});
test('original CRLF and CR source slices are retained', () => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const source = `# Заголовок${newline}${newline}\`\`\`js${newline}let n = 1;${newline}\`\`\`${newline}`;
    assert.equal(tokenize(source).map(t => t.originalRaw ?? t.raw).join(''), source);
  }
});
test('plain user text cannot turn into Markdown syntax or entities', () => {
  assert.equal(escapeText('# [x] | **a** &copy;'), '\\# \\[x\\] \\| \\*\\*a\\*\\* &amp;copy;');
});
test('entity-derived whitespace cannot become Markdown block syntax', () => {
  assert.equal(escapeText('\ttext\n\nnext\u00a0word\r'), '&#9;text&#10;&#10;next&nbsp;word&#13;');
});
test('source review detects changed or removed protected fragments without warning on unrelated edits', () => {
  const source = '<custom>keep</custom>\n\nVisible text\n\n[id]: /target\n';
  assert.equal(protectedSourceChanges(source, source.replace('Visible text', 'New text')), 0);
  assert.equal(protectedSourceChanges(source, source.replace('<custom>keep</custom>', '')), 1);
  assert.equal(protectedSourceChanges(source, source.replace('/target', '/other')), 1);
  assert.equal(protectedSourceChanges(source.replace(/\n/g, '\r\n'), source), 0);
  assert.deepEqual(sourceDiff('first\nsame\nold\nlast', 'first\nsame\nnew\nlast'), { before: 'first\nsame\nold\nlast', after: 'first\nsame\nnew\nlast' });
});
