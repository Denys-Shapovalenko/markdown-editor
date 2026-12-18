import { test, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
const source = '---\ntitle: DOCX verification\n---\n\n# Export verification Перевірка експорту\n\nText **bold** and *italic*, ~~deleted~~, `inline code`, [OpenAI](https://openai.com), [details](#details). Emoji 👋.\n\n5. First numbered item\n6. Second numbered item\n   - Nested bullet\n   - [x] Completed task\n\n> Quoted paragraph\n\n## Details\n\n| State | Description | Value |\n| :---: | :--- | ---: |\n| OK | **Editable** table<br><br>Second paragraph | 42 |\n| Wait | Long text wraps inside this cell without clipping | 100 |\n\n```text\nCode <xml> & content\n\tSecond line\n```\n\n![Pixel](pixel.png)\n\n![Missing](missing.png)\n\n![Remote](https://no-network.invalid/image.png)\n\n---\n';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.__markdownEditorLanguage = 'en'; window.__hostMessages = []; window.chrome ??= {}; window.chrome.webview = { postMessage: value => window.__hostMessages.push(value), addEventListener() {} }; });
  await page.route('**/pixel.png', route => route.fulfill({ body: pixel, contentType: 'image/png' }));
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
});

test('DOCX menu routes the native export command and remains available in source mode', async ({ page }) => {
  await page.locator('#menu-bar [data-menu="file"] summary').click();
  await page.locator('[data-v2="docx"]').click();
  expect(await page.evaluate(() => window.__hostMessages.some(message => message.type === 'command' && message.command === 'docx'))).toBe(true);
  await page.evaluate(() => document.querySelector('[data-v2="source"]').click());
  await expect(page.locator('[data-v2="docx"]')).toBeEnabled();
});

test('DOCX captures editable structure, image fallback, Unicode, and exact source preservation', async ({ page }) => {
  const requests = []; page.on('request', request => { if (request.url().includes('no-network.invalid')) requests.push(request.url()); });
  await page.evaluate(value => window.markdownEditor.load(value, 'Verification.md'), source);
  const payload = await page.evaluate(async () => (await window.markdownEditor.receive({ type: 'docx' })).docx);
  expect(payload.blocks.some(node => node.tag === 'h1')).toBe(true);
  expect(payload.blocks.some(node => node.tag === 'table')).toBe(true);
  expect(payload.blocks.find(node => node.tag === 'ol').start).toBe(5);
  expect(payload.blocks.find(node => node.tag === 'pre').children[0].text).toContain('title: DOCX verification');
  expect(payload.missingImages).toBe(2); expect(requests).toEqual([]);
  expect(JSON.stringify(payload)).toContain('data:image/png;base64,');
  expect(await page.evaluate(() => window.markdownEditor.export())).toBe(source);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await mkdir('artifacts/docx-tests', { recursive: true });
  await writeFile('artifacts/docx-tests/document.json', JSON.stringify(payload));
});

test('DOCX reuses protected-source export cancellation and renders Mermaid as PNG', async ({ page }) => {
  const value = '# Diagram\n\n```mermaid\ngraph LR\n A[Start] --> B[Done]\n```\n';
  await page.evaluate(value => window.markdownEditor.load(value, 'Diagram.md'), value);
  const preparation = page.evaluate(() => window.markdownEditor.receive({ type: 'prepareExport' }));
  await expect(page.locator('#profile-dialog')).toBeVisible();
  await expect(page.locator('#profile-export-note')).toContainText('DOCX');
  await page.locator('[data-profile="cancel"]').click(); expect((await preparation).cancelled).toBe(true);
  const result = await page.evaluate(async () => (await window.markdownEditor.receive({ type: 'docx' })).docx);
  expect(result.missingImages).toBe(0); expect(JSON.stringify(result)).toContain('data:image/png;base64,');
  expect(await page.evaluate(() => window.markdownEditor.export())).toBe(value);
  await mkdir('artifacts/docx-tests', { recursive: true }); await writeFile('artifacts/docx-tests/diagram.json', JSON.stringify(result));
});

test('DOCX command is localized in Ukrainian', async ({ page }) => {
  await page.addInitScript(() => { window.__markdownEditorLanguage = 'uk'; }); await page.reload();
  await expect(page.locator('[data-v2="docx"]')).toContainText('Експорт у DOCX');
});
