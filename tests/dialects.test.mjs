import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProfile, profiles, profileSupports, scanExtensions, compatibilityReport } from '../src/MarkdownEditor/Editor/dialects.js';
import { tokenize } from '../src/MarkdownEditor/Editor/markdown.js';
import { protectedSourceChanges } from '../src/MarkdownEditor/Editor/source-review.js';

export const extensionExamples = [
  ['front-matter', '---\ntitle: Test\ntags: [one, two]\n---\n'],
  ['front-matter', '+++\ntitle = "Test"\n+++\n'],
  ['footnotes', 'Text[^note]\n\n[^note]: First line\n    Second line\n'],
  ['footnotes', 'Text[^note]\n\n[^note]: First line\n  Two-space continuation\n'],
  ['definitions', 'Term\n: Definition\n    Continuation\n'],
  ['definitions', 'Term\n\n: Definition\n'],
  ['attributes', '# Heading\n{#custom .wide}\n'],
  ['attributes', 'A [link](https://example.test){: .special}\n'],
  ['abbreviations', '*[HTML]: Hyper Text Markup Language\n'],
  ['callouts', '> [!NOTE]+ Custom title\n> Content\n> > [!warning]\n> > Nested\n'],
  ['admonitions', '!!! warning "Title"\n    First paragraph\n\n    Next paragraph\n'],
  ['math', '$$\nx^2 + y^2 = 1\n$$\n'],
  ['math', 'Inline $x^2$ and \\(y\\).\n'],
  ['math', '```math\nx^2\n```\n'],
  ['mermaid', '```mermaid\ngraph LR\n  A --> B\n```\n'],
  ['mermaid', '```{.mermaid}\ngraph LR\n```\n'],
  ['advanced-tables', '+---+---+\n| A | B |\n+===+===+\n| C | D |\n+---+---+\n'],
  ['advanced-tables', '| A | B |\n| --- | --- |\n| C | D |\n[Caption]\n'],
  ['advanced-tables', '| A | B |\n| --- | --- |\n| C ||\n'],
  ['advanced-tables', '| A | B |\n| --- | --- |\n| C | D |\n| === | === |\n| Footer | Text |\n'],
  ['advanced-tables', '| A | B |\n| --- | --- |\n| C | D |\n\n[Caption]\n'],
  ['wikilinks', '![[Note#Heading|Alias]]\n'],
  ['comments', '%% Private\nMore private text\n%%\n'],
  ['block-references', 'Paragraph ^block-id\n'],
  ['gitlab-references', 'See group/project!123 and &12.\n'],
  ['highlight', 'This is ==highlighted==.\n']
];

test('profile configuration is explicit, canonical, and limits MkDocs options', () => {
  assert.deepEqual(normalizeProfile('gfm'), { id: 'gfm', extensions: [] });
  assert.deepEqual(normalizeProfile({ id: 'mkdocs', extensions: ['math', 'tables', 'math'] }), { id: 'mkdocs', extensions: ['math', 'tables'] });
  assert.throws(() => normalizeProfile('unknown'));
  assert.throws(() => normalizeProfile({ id: 'mkdocs', extensions: ['execute'] }));
  assert(profileSupports('gitlab', 'mermaid')); assert(!profileSupports('php-extra', 'mermaid'));
  assert(!profileSupports({ id: 'mkdocs', extensions: [] }, 'tables'));
});

test('extended constructs are detected and protected under every profile with exact line endings', () => {
  for (const [feature, example] of extensionExamples) for (const profile of profiles) for (const newline of ['\n', '\r\n', '\r']) {
    const source = (example + '\nUnrelated paragraph\n').replace(/\n/g, newline);
    const tokens = tokenize(source, profile.id);
    assert.equal(tokens.map(token => token.originalRaw ?? token.raw).join(''), source, feature);
    assert(tokens.some(token => !token.supported && token.extensions?.includes(feature)), `${feature} / ${profile.id}`);
    assert(tokens.some(token => token.supported && token.raw.includes('Unrelated paragraph')), `${feature}: adjacent paragraph`);
  }
});

test('literal code, escaped markers, ordinary breaks and prices are not detected as extensions', () => {
  for (const source of ['---\n\nParagraph\n', '```text\n[^note]: text\n[[wiki]]\n$$\n```\n', '```text\n| A | B |\n| --- | --- |\n| Spanning ||\n```\n', '    [[wiki]]\n    [^note]: example\n', '`[[wiki]]` and `\\(x\\)`\n', '\\[\\[literal\\]\\] and \\$x\\$\n', 'Costs $5 and $10.\n']) {
    assert.deepEqual(scanExtensions(source).findings, [], source);
  }
});

test('profile restrictions protect GFM-only constructs without silently changing the profile', () => {
  const source = '| A |\n| --- |\n| B |\n\n- [x] Task\n\n~~Gone~~ and www.example.test\n';
  assert(tokenize(source, 'gfm').filter(token => token.type !== 'space').every(token => token.supported));
  assert(tokenize(source, 'commonmark').filter(token => token.type !== 'space').every(token => !token.supported));
  const result = compatibilityReport(source, 'commonmark', tokenize(source, 'commonmark'));
  assert.deepEqual(new Set(result.features.map(feature => feature.feature)), new Set(['tables', 'tasks', 'strikethrough', 'autolinks']));
  assert(result.features.every(feature => !feature.enabled)); assert.equal(result.profile.id, 'commonmark');
});

test('ordinary headings between thematic breaks are not mistaken for YAML comments', () => {
  assert.deepEqual(scanExtensions('---\n# Heading\n---\n').findings, []);
  assert(scanExtensions('---\n# Metadata comment\ntitle: Example\n---\n').findings.some(finding => finding.feature === 'front-matter'));
});

test('nested extensions and protected-source deletion are detected before writing', () => {
  for (const source of ['- Text[^note]\n\n[^note]: Note\n', '> > [!warning]\n> > Nested\n', '- !!! note\n    Body\n']) {
    assert(tokenize(source, 'obsidian').some(token => !token.supported && token.extensions?.length));
    assert(protectedSourceChanges(source, '', 'obsidian') > 0);
  }
  const source = 'Text[^note]\n\n[^note]: Keep\n\nVisible\n';
  assert.equal(protectedSourceChanges(source, source.replace('Visible', 'Edited'), 'php-extra'), 0);
  assert(protectedSourceChanges(source, source.replace('Keep', 'Changed'), 'php-extra') > 0);
});

test('extension recognition does not consume following link definitions or change their scope', () => {
  const tokens = tokenize('[Link][id]\n\n```mermaid\ngraph LR\n```\n\n[id]: /target\n', 'gitlab');
  const link = tokens[0].tokens[0]; assert.equal(link.type, 'link'); assert.equal(link.href, '/target');
});
