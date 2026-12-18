import test from 'node:test';
import assert from 'node:assert/strict';
import { createHunspellFromFiles } from 'hunspell-wasm';
import { normalizeWord, spellingWords, spellingLanguage } from '../src/MarkdownEditor/Editor/spelling-text.js';

test('spelling tokenization preserves offsets and excludes URLs, paths, email and identifiers', () => {
  const source = "п’ять помлка helllo https://example.test/helllo C:\\helllo\\file.md user@helllo.test key_helllo helllo123";
  const tokens = spellingWords(source); assert.deepEqual(tokens.map(item => item.word), ['п’ять', 'помлка', 'helllo']);
  for (const token of tokens) assert.equal(source.slice(token.start, token.end), token.word);
  assert.equal(normalizeWord('П’ЯТЬ'), "п'ять"); assert.equal(spellingLanguage('документ'), 'uk'); assert.equal(spellingLanguage('hello'), 'en'); assert.equal(spellingLanguage('докyмент'), 'mixed');
});

test('the bundled Hunspell dictionaries handle Ukrainian inflections, apostrophes and real suggestions', async () => {
  const uk = await createHunspellFromFiles('src/MarkdownEditor/Editor/vendor/spelling/uk.aff', 'src/MarkdownEditor/Editor/vendor/spelling/uk.dic');
  try {
    for (const word of ['українська', 'документ', 'документами', "п'ять", 'п’ять', 'проєкт']) assert.equal(uk.testSpelling(word), true, word);
    assert.equal(uk.testSpelling('помлка'), false); assert(uk.getSpellingSuggestions('помлка').includes('помилка'));
  } finally { uk.dispose(); }
});

test('the bundled English dictionary rejects a typo and suggests its correction', async () => {
  const en = await createHunspellFromFiles('src/MarkdownEditor/Editor/vendor/spelling/en.aff', 'src/MarkdownEditor/Editor/vendor/spelling/en.dic');
  try { assert.equal(en.testSpelling('hello'), true); assert.equal(en.testSpelling('helllo'), false); assert(en.getSpellingSuggestions('helllo').includes('hello')); } finally { en.dispose(); }
});

test('path and email exclusion remains usable for a very long token without delimiters', () => {
  assert.deepEqual(spellingWords('a'.repeat(300100) + ' helllo').map(item => item.word), ['helllo']);
});
