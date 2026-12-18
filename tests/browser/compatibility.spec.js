import { test, expect } from '@playwright/test';
import MarkdownIt from 'markdown-it';
import { specificationExamples } from '../spec-corpus.mjs';
import { mkdir, writeFile } from 'node:fs/promises';

const examples = await specificationExamples();
const independent = new MarkdownIt({ html: true, linkify: true });

async function semanticFailures(page, results) {
  const rendered = results.map(result => ({ ...result, beforeHtml: independent.render(result.source), afterHtml: independent.render(result.output) }));
  return page.evaluate(results => {
    const normalize = html => {
      const template = document.createElement('template'); template.innerHTML = html;
      const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('pre,code')) walker.currentNode.data = walker.currentNode.data.replace(/[ \t\r\n]+/g, ' ');
      for (const block of template.content.querySelectorAll('p,h1,h2,h3,h4,h5,h6,th,td')) {
        if (block.firstChild?.nodeType === Node.TEXT_NODE) block.firstChild.data = block.firstChild.data.trimStart();
        if (block.lastChild?.nodeType === Node.TEXT_NODE) block.lastChild.data = block.lastChild.data.trimEnd();
      }
      return template.innerHTML;
    };
    return results.filter(result => normalize(result.beforeHtml) !== normalize(result.afterHtml));
  }, rendered);
}

test('all 1324 official examples remain exact through opening and unrelated edits', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
  const failures = await page.evaluate(async examples => {
    const { MarkdownDocument } = await import('/markdown.js');
    const failures = [];
    for (const example of examples) {
      const editor = document.createElement('div'); const model = new MarkdownDocument(editor);
      try {
        model.load(example.markdown);
        if (model.export() !== example.markdown) throw new Error('Unedited source differs');
        const paragraph = document.createElement('p'); paragraph.textContent = 'COMPATIBILITYSENTINEL'; editor.append(paragraph);
        const output = model.export();
        if (!output.startsWith(example.markdown)) throw new Error(JSON.stringify({ source: example.markdown, output }));
      } catch (error) { failures.push(`${example.suite} ${example.example}: ${error.message}`); }
    }
    return failures;
  }, examples);
  expect(failures.slice(0, 5)).toEqual([]);
});

test('editable official paragraphs retain their independently rendered meaning after an edit', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
  const results = await page.evaluate(async examples => {
    const { MarkdownDocument } = await import('/markdown.js');
    const results = [];
    for (const example of examples) {
      const editor = document.createElement('div'); const model = new MarkdownDocument(editor); model.load(example.markdown);
      const block = [...editor.children].find(node => /^P$|^H[1-6]$/.test(node.tagName) && node.dataset.sourceId);
      if (!block) continue;
      if (!block.textContent && block.children.length === 1 && block.firstElementChild.tagName === 'BR') block.firstElementChild.remove();
      block.append(document.createTextNode(' COMPATIBILITYSENTINEL'));
      results.push({ suite: example.suite, example: example.example, source: example.markdown, output: model.export().replace(' COMPATIBILITYSENTINEL', '') });
    }
    return results;
  }, examples);
  const failures = await semanticFailures(page, results);
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/compatibility-failures.json', JSON.stringify(failures, null, 2));
  expect(failures.slice(0, 5)).toEqual([]);
});

test('official editable containers retain their independently rendered meaning after a text edit', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
  const results = await page.evaluate(async examples => {
    const { MarkdownDocument } = await import('/markdown.js');
    const results = [];
    for (const example of examples) {
      const editor = document.createElement('div'); const model = new MarkdownDocument(editor); model.load(example.markdown);
      const block = [...editor.children].find(node => ['UL', 'OL', 'TABLE', 'BLOCKQUOTE', 'PRE'].includes(node.tagName));
      if (!block) continue;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT); const text = walker.nextNode();
      if (!text) continue;
      text.insertData(text.length - (text.data.match(/\s*$/)?.[0].length ?? 0), ' COMPATIBILITYSENTINEL');
      results.push({ suite: example.suite, example: example.example, source: example.markdown, output: model.export().replace(' COMPATIBILITYSENTINEL', '') });
    }
    return results;
  }, examples);
  const failures = await semanticFailures(page, results);
  await writeFile('artifacts/container-compatibility-failures.json', JSON.stringify(failures, null, 2));
  expect(failures.slice(0, 5)).toEqual([]);
});

test('reference links, reference images and definitions survive edits to their containing paragraph', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
  const source = '[full][id], [collapsed][], [shortcut], ![photo][image].\n\n[id]: /target "Title"\n[collapsed]: /collapsed\n[shortcut]: /shortcut\n[image]: images/photo.png "Photo"\n';
  await page.evaluate(source => {
    window.markdownEditor.load(source);
    document.querySelector('#editor p').append(' More text');
    document.querySelector('#editor').dispatchEvent(new Event('input', { bubbles: true }));
  }, source);
  const output = await page.evaluate(() => window.markdownEditor.export());
  for (const raw of ['[full][id]', '[collapsed][]', '[shortcut]', '![photo][image]', '[id]: /target "Title"', '[image]: images/photo.png "Photo"']) expect(output).toContain(raw);
  expect(independent.render(output)).toContain('href="/target"');
  await page.evaluate(source => window.markdownEditor.load(source), output);
  await expect(page.locator('#editor a')).toHaveCount(3);
});

test('saving protected source changes requires review and cancellation retains the draft', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
  const source = '<custom>keep me</custom>\n\nVisible text\n';
  await page.evaluate(source => window.markdownEditor.load(source), source);
  await page.locator('#menu-bar [data-menu="view"] summary').click();
  await page.locator('#menu-bar [data-v2="source"]').click();
  await page.locator('#source-editor').fill('Visible text\n');
  await page.evaluate(() => { window.pendingSaveReview = window.markdownEditor.receive({ type: 'prepareSave' }); });
  await expect(page.locator('#source-review-dialog')).toBeVisible();
  await expect(page.locator('#source-review-dialog textarea').first()).toHaveValue(source);
  await page.locator('[data-review="cancel"]').click();
  expect((await page.evaluate(() => window.pendingSaveReview)).cancelled).toBe(true);
  await expect(page.locator('#source-editor')).toHaveValue('Visible text\n');
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
  await page.evaluate(() => { window.pendingSaveReview = window.markdownEditor.receive({ type: 'prepareSave' }); });
  await page.locator('[data-review="confirm"]').click();
  const response = await page.evaluate(() => window.pendingSaveReview);
  expect(response.cancelled).toBe(false); expect(response.markdown).toBe('Visible text\n');
});

test('presentation capture does not mark protected definitions dirty or block source mode', async ({ page }) => {
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
  const source = '[Guide][guide]\n\n[guide]: https://example.com/docs\n';
  await page.evaluate(source => window.markdownEditor.load(source), source);
  await page.screenshot();
  expect(await page.evaluate(() => window.markdownEditor.export())).toBe(source);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await page.locator('#menu-bar [data-menu="view"] summary').click();
  await page.locator('#menu-bar [data-v2="source"]').click();
  await expect(page.locator('#source-editor')).toBeVisible();
  await expect(page.locator('#source-editor')).toHaveValue(source);
});
