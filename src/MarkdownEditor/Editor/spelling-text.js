// Token offsets refer to the original text; normalization is used only for dictionary lookup.
export const normalizeWord = word => word.normalize('NFC').replace(/[’ʼ]/g, "'").toLocaleLowerCase('uk');
export function spellingWords(text) {
  const excluded = [], result = [], extensions = new Set(['md', 'txt', 'json', 'js', 'cs', 'png', 'jpg', 'pdf', 'exe']);
  // Whitespace chunks avoid unbounded backtracking on very long tokens without an @ or slash.
  for (const match of text.matchAll(/\S+/gu)) {
    const value = match[0], dot = value.lastIndexOf('.');
    const extension = dot >= 0 ? value.slice(dot + 1, dot + 12).replace(/[^a-z].*$/i, '').toLowerCase() : '';
    if (value.includes('@') || value.includes('/') || value.includes('\\') || /^www\./i.test(value) || extensions.has(extension)) excluded.push([match.index, match.index + value.length]);
  }
  let skip = 0;
  for (const match of text.matchAll(/[\p{L}\p{M}]+(?:['’ʼ-][\p{L}\p{M}]+)*/gu)) {
    const start = match.index, end = start + match[0].length;
    while (excluded[skip]?.[1] <= start) skip++;
    if (match[0].length <= 1 || match[0].length > 80 || (excluded[skip] && start < excluded[skip][1] && end > excluded[skip][0]) || /[\d_]/u.test(text[start - 1] ?? '') || /[\d_]/u.test(text[end] ?? '')) continue;
    result.push({ word: match[0], start, end });
  }
  return result;
}
export function spellingLanguage(word) {
  const cyrillic = /\p{Script=Cyrillic}/u.test(word), latin = /\p{Script=Latin}/u.test(word);
  return cyrillic && latin ? 'mixed' : cyrillic ? 'uk' : latin ? 'en' : null;
}
