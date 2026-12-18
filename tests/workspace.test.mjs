import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFile, buildIndex, searchFiles, resolveLocal, fragmentOffset, sourceVersion } from '../src/MarkdownEditor/Editor/workspace-index.js';

const root = 'C:\\Notes';
const file = (path, markdown, id = 'gfm') => ({ path: root + '\\' + path, markdown, profile: { id } });
test('source versions agree with the native UTF-16 fingerprint including surrogate pairs and CRLF', () => {
  assert.equal(sourceVersion('Unicode 🙂\r\n'), '12:54110634');
  assert.notEqual(sourceVersion('Unicode 🙂\r\n'), sourceVersion('Unicode 🙂\n'));
});
test('folder links resolve standard links, references and backlinks without crawling outside the root', () => {
  const files = buildIndex(root, [file('a.md', '[Target](sub/b.md#second) and [ref][x]\n\n[x]: sub/b.md\n'), file('sub\\b.md', '# First\n\n## Second\n')]);
  assert.equal(files[0].links.length, 2);
  for (const link of files[0].links) assert.equal(link.target.path, files[1].path);
  assert.equal(fragmentOffset(files[1], 'second'), 9);
  for (const href of ['https://example.com', 'file:///c:/Notes/a.md', '//host/a.md', '../../NotesX/a.md', 'javascript:alert(1)', '%zz']) assert.equal(resolveLocal(root, files[0].path, href, files), null);
});
test('code, HTML, comments, image embeds and escaped hashtags do not become navigation metadata', () => {
  const item = analyzeFile(file('a.md', '```md\n[code](b.md) #code\n```\n\n`[inline](b.md) #inline`\n\n<!-- [comment](b.md) #comment -->\n\n![image](b.md)\n\n<div> #raw\n</div>\n\n[real](b.md) #real \\#escaped\n'));
  assert.deepEqual(item.links.map(link => link.href), ['b.md']);
  assert.deepEqual(item.tags.map(tag => tag.tag), ['real']);
});
test('wikilinks are indexed only for Obsidian and ambiguous basenames remain unresolved', () => {
  const common = buildIndex(root, [file('a.md', '[[Target]]\n'), file('Target.md', '')]);
  assert.equal(common[0].links.length, 0);
  const obsidian = buildIndex(root, [file('a.md', '[[Target#Heading|Alias]] ![[Target]]\n', 'obsidian'), file('Target.md', '# Heading\n')]);
  assert.equal(obsidian[0].links.length, 1); assert.equal(obsidian[0].links[0].target.path, obsidian[1].path);
  const ambiguous = buildIndex(root, [file('a.md', '[[Target]]\n', 'obsidian'), file('x\\Target.md', ''), file('y\\Target.md', '')]);
  assert.equal(ambiguous[0].links[0].target, null);
});
test('literal folder search returns exact Unicode/CRLF offsets, line numbers and bounded results', () => {
  const files = [file('a.md', 'İ first\r\nУкраїнський text.*\r\nTEXT.*\n')];
  const result = searchFiles(files, 'text.*');
  assert.equal(result.results.length, 2); assert.equal(result.results[0].line, 2);
  for (const item of result.results) assert.equal(files[0].markdown.slice(item.offset, item.offset + item.length).toLowerCase(), 'text.*');
  assert.equal(searchFiles([file('a.md', 'x '.repeat(300))], 'x').results.length, 200);
  assert.equal(searchFiles([file('a.md', 'x '.repeat(300))], 'x').limited, true);
});
test('links and tags retain offsets after CRLF and duplicate heading slugs navigate independently', () => {
  const source = '# Heading\r\n\r\n# Heading\r\n\r\n[Second](b.md) #робота/план\r\n';
  const item = analyzeFile(file('a.md', source));
  assert.equal(source.slice(item.links[0].offset, item.links[0].offset + item.links[0].length), '[Second](b.md)');
  assert.equal(source.slice(item.tags[0].offset, item.tags[0].offset + item.tags[0].length), '#робота/план');
  assert.equal(fragmentOffset(item, 'heading-1'), source.indexOf('# Heading', 1));
  assert.equal(fragmentOffset(item, 'missing'), null);
});
