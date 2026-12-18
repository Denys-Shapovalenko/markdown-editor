import { readFile } from 'node:fs/promises';

export async function specificationExamples() {
  const commonmark = JSON.parse(await readFile(new URL('./fixtures/commonmark-0.31.2.json', import.meta.url), 'utf8'));
  const gfmSource = await readFile(new URL('./fixtures/gfm-0.29.spec.txt', import.meta.url), 'utf8');
  const gfm = [...gfmSource.matchAll(/^`{32} example[^\n]*\n([\s\S]*?)^\.\n([\s\S]*?)^`{32}\s*$/gm)].map((match, index) => ({
    example: index + 1, markdown: match[1].replace(/→/g, '\t'), html: match[2].replace(/→/g, '\t'), section: 'GFM'
  }));
  if (commonmark.length !== 652 || gfm.length !== 672) throw new Error('Incomplete specification corpus');
  return [...commonmark.map(example => ({ ...example, suite: 'CommonMark' })), ...gfm.map(example => ({ ...example, suite: 'GFM' }))];
}
