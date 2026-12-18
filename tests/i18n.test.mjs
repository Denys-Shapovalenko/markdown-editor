import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { selectLanguage, initializeLocalization, t } from '../src/MarkdownEditor/Editor/i18n.js';
import translations from '../src/MarkdownEditor/Editor/translations.js';

test('Windows UI language determines Ukrainian or English independently of region and keyboard', () => {
  for (const culture of ['uk', 'uk-UA', 'ru', 'ru-RU', 'RU-UA']) assert.equal(selectLanguage(culture), 'uk');
  for (const culture of ['', 'en', 'en-US', 'de-DE', 'fr-FR', 'ukulele', null]) assert.equal(selectLanguage(culture), 'en');
  initializeLocalization('ru-RU');
  assert.equal(t('Save'), 'Зберегти');
  assert.equal(t('Row {0} · column {1}', 2, 3), 'Рядок 2 · стовпець 3');
  assert.equal(t('Undo (Ctrl+Z)'), 'Скасувати (Ctrl+Z)');
  assert.equal(t('Unknown resource'), 'Unknown resource');
  initializeLocalization('en-US');
  assert.equal(t('Save'), 'Save');
});

test('application message lookups have Ukrainian resources and matching placeholders', async () => {
  const resource = await readFile(new URL('../src/Shared/strings.tsv', import.meta.url), 'utf8');
  const nativeTranslations = Object.fromEntries(resource.replace(/\r/g, '').trimEnd().split('\n').map(line => line.split('\t')));
  assert.deepEqual(translations, nativeTranslations, 'Native and embedded editor resources must match');
  const folders = ['../src/MarkdownEditor/', '../src/MarkdownEditor.Launcher/', '../src/MarkdownEditor/Editor/'];
  for (const folder of folders) {
    for (const name of await readdir(new URL(folder, import.meta.url))) {
      if (!/\.(?:cs|js)$/.test(name) || name === 'translations.js') continue;
      const source = await readFile(new URL(folder + name, import.meta.url), 'utf8');
      for (const match of source.matchAll(/(?:\bt|L\.Text)\((['"])([^'"\r\n]*?)\1/g)) {
        assert(Object.hasOwn(translations, match[2]), `${name}: missing ${match[2]}`);
      }
    }
  }
  for (const [english, ukrainian] of Object.entries(translations)) {
    assert.deepEqual(english.match(/\{\d+\}/g), ukrainian.match(/\{\d+\}/g), english);
  }
});
