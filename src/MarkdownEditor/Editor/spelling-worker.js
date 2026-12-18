import { createHunspellFromStrings } from './vendor/spelling/dist/Hunspell.js';
import { normalizeWord, spellingLanguage } from './spelling-text.js';

const dictionaries = new Map(), cache = new Map();
async function dictionary(language) {
  if (!dictionaries.has(language)) dictionaries.set(language, (async () => {
    const files = await Promise.all(['aff', 'dic'].map(async extension => {
      const response = await fetch(new URL(`./vendor/spelling/${language}.${extension}`, import.meta.url));
      if (!response.ok) throw new Error('Dictionary unavailable');
      return response.text();
    }));
    return createHunspellFromStrings(...files);
  })());
  return dictionaries.get(language);
}
let queue = Promise.resolve();
self.onmessage = event => { queue = queue.then(async () => {
  const { id, type, mode, words = [], word = '' } = event.data;
  try {
    if (type === 'suggest') {
      const language = spellingLanguage(word);
      const suggestions = language && language !== 'mixed' ? (await dictionary(language)).getSpellingSuggestions(word.normalize('NFC').replace(/[’ʼ]/g, "'")).slice(0, 6) : [];
      self.postMessage({ id, suggestions }); return;
    }
    const incorrect = [];
    for (const value of words.slice(0, 6000)) {
      const language = spellingLanguage(value);
      if (!language) continue;
      const key = mode + ':' + value;
      if (!cache.has(key)) cache.set(key, language === 'mixed' || (mode !== 'both' && mode !== language) || !(await dictionary(language)).testSpelling(value.normalize('NFC').replace(/[’ʼ]/g, "'")));
      if (cache.get(key)) incorrect.push(value);
    }
    if (cache.size > 20000) cache.clear();
    self.postMessage({ id, incorrect });
  } catch { self.postMessage({ id, error: true }); }
}).catch(() => {}); };
