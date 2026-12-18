import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => { await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });
const load = (page, source, path = null) => page.evaluate(([source, path]) => window.markdownEditor.load(source, path ? path.split('\\').at(-1) : 'Untitled', { documentKey: path }), [source, path]);
const output = page => page.evaluate(() => window.markdownEditor.export());
const issues = page => page.evaluate(() => window.markdownEditor.spelling.issues);
async function checked(page) { await expect(page.locator('#spelling-status')).toHaveText(/^Spelling: \d+$/, { timeout: 30000 }); }
async function openSettings(page) { await page.locator('#spelling-status').click(); }
async function openSnapshots(page) { await page.locator('[data-menu=file] summary').click(); await page.getByRole('button', { name: 'Local snapshots…', exact: true }).click(); await expect(page.locator('#snapshot-create')).toBeEnabled(); }
async function rightClickWord(page, word) {
  const point = await page.evaluate(word => { const walker = document.createTreeWalker(document.querySelector('#editor'), NodeFilter.SHOW_TEXT); let node; while (node = walker.nextNode()) { const index = node.data.indexOf(word); if (index < 0) continue; const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + word.length); const box = range.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; } }, word);
  await page.mouse.click(point.x, point.y, { button: 'right' });
}

test('offline Ukrainian and English checks preserve exact CRLF source, formatting and clean state', async ({ page }) => {
  const external = []; page.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:4173/')) external.push(request.url()); });
  const source = '# Документ\r\n\r\nУкраїнська помлка and **helllo**.\r\n'; await load(page, source); await checked(page);
  expect((await issues(page)).map(item => item.word)).toEqual(['помлка', 'helllo']); expect(await output(page)).toBe(source);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false); expect(await page.evaluate(() => CSS.highlights.get('spelling-errors').size)).toBe(2); expect(external).toEqual([]);
  await page.screenshot({ path: 'artifacts/screenshots/2.9-spelling.png' });
});

test('a context-menu correction is undoable and preserves surrounding formatting', async ({ page }) => {
  await load(page, 'A **helllo** word.\n'); await checked(page); await rightClickWord(page, 'helllo');
  await page.locator('#spelling-context').getByRole('menuitem', { name: 'hello', exact: true }).click({ timeout: 20000 });
  expect(await output(page)).toBe('A **hello** word.\n'); await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe('A **helllo** word.\n');
});

test('code, Mermaid, protected markup, URLs, paths and identifiers are excluded', async ({ page }) => {
  await load(page, 'Hello `helllo` https://example.invalid/helllo user@helllo.invalid C:\\helllo\\file.md key_helllo\n\n```js\nhelllo\n```\n\n<custom>helllo</custom>\n\n```mermaid\nflowchart LR\nA[helllo] --> B[hello]\n```\n'); await checked(page);
  expect(await issues(page)).toEqual([]);
});

test('ignore once and per-document ignore remain separate between tabs', async ({ page }) => {
  await load(page, 'helllo helllo\n'); await checked(page); await rightClickWord(page, 'helllo'); await page.getByRole('menuitem', { name: 'Ignore once', exact: true }).click(); await checked(page); expect(await issues(page)).toHaveLength(1);
  await page.evaluate(() => window.markdownEditor.receive({ type: 'activateDocument', payload: { id: 'other' } })); await load(page, 'helllo\n'); await checked(page); expect(await issues(page)).toHaveLength(1);
  await rightClickWord(page, 'helllo'); await page.getByRole('menuitem', { name: 'Ignore in this document', exact: true }).click(); await checked(page); expect(await issues(page)).toEqual([]);
  await page.evaluate(() => window.markdownEditor.receive({ type: 'activateDocument', payload: { id: 'initial' } })); await checked(page); expect(await issues(page)).toHaveLength(1);
});

test('personal and folder dictionaries persist and project words do not leak to another folder', async ({ page }) => {
  await load(page, 'helllo projjectword\n', 'C:\\Notes\\A.md'); await checked(page); await openSettings(page);
  await page.locator('#spelling-personal').fill('helllo'); await page.locator('#spelling-project').fill('projjectword'); await page.locator('#spelling-apply').click(); await checked(page); expect(await issues(page)).toEqual([]);
  await page.reload(); await page.waitForFunction(() => window.markdownEditor); await load(page, 'helllo projjectword\n', 'C:\\Notes\\B.md'); await checked(page); expect(await issues(page)).toEqual([]);
  await load(page, 'helllo projjectword\n', 'C:\\Other\\B.md'); await checked(page); expect((await issues(page)).map(item => item.word)).toEqual(['projjectword']);
});

test('language choice is independent from UI and Off removes highlights without changing source', async ({ page }) => {
  await load(page, 'Hello документ\n'); await checked(page); expect(await issues(page)).toEqual([]); await openSettings(page);
  await page.locator('#spelling-language').selectOption('en'); await page.locator('#spelling-apply').click(); await checked(page); expect((await issues(page)).map(item => item.word)).toEqual(['документ']);
  await openSettings(page); await page.locator('#spelling-language').selectOption('off'); await page.locator('#spelling-apply').click(); await expect(page.locator('#spelling-status')).toHaveText('Spelling: off'); expect(await page.evaluate(() => CSS.highlights.has('spelling-errors'))).toBe(false); expect(await output(page)).toBe('Hello документ\n');
});

test('preferred term suggestions are explicit and preserve the original until selected', async ({ page }) => {
  await load(page, 'The old term is here.\n', 'C:\\Notes\\A.md'); await openSettings(page); await page.locator('#spelling-terms').fill('old term = preferred term'); await page.locator('#spelling-apply').click(); await checked(page);
  expect((await issues(page)).find(item => item.preferred)?.preferred).toBe('preferred term'); expect(await output(page)).toBe('The old term is here.\n');
  await rightClickWord(page, 'old term'); await page.locator('#spelling-context').getByRole('menuitem', { name: 'preferred term', exact: true }).click(); await expect(page.locator('#editor p')).toHaveText('The preferred term is here.'); expect(await output(page)).toContain('preferred term');
  await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe('The old term is here.\n');
});

test('in-flight results cannot mark another tab or pending Markdown source', async ({ page }) => {
  await load(page, 'helllo\n'); await page.waitForTimeout(650); await page.evaluate(() => window.markdownEditor.receive({ type: 'activateDocument', payload: { id: 'other' } })); await load(page, 'Hello\n'); await checked(page); expect(await issues(page)).toEqual([]);
  await page.locator('[data-menu=view] summary').click(); await page.locator('[data-v2=source]').click(); await page.locator('#source-editor').fill('helllo'); await expect(page.locator('#spelling-status')).toHaveText('Spelling'); expect(await issues(page)).toEqual([]);
});

test('snapshots preview exact source, restore as unsaved, back up current text and support undo', async ({ page }) => {
  await load(page, 'Original **bold**\r\n', 'C:\\Notes\\A.md'); await openSnapshots(page); await page.locator('#snapshot-label').fill('Baseline'); await page.locator('#snapshot-create').click(); await expect(page.locator('#snapshot-list option')).toHaveCount(1); await expect(page.locator('#snapshot-preview')).toHaveValue('Original **bold**\n');
  await page.locator('#snapshots-dialog [data-close]').click(); await page.locator('#editor p').press('End'); await page.keyboard.type(' changed'); const changed = await output(page);
  await openSnapshots(page); await page.locator('#snapshot-restore').click(); await expect(page.locator('#snapshots-dialog')).not.toBeVisible(); expect(await output(page)).toBe('Original **bold**\r\n');
  await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe(changed);
  await openSnapshots(page); await expect(page.locator('#snapshot-list option')).toHaveCount(2); await expect(page.locator('#snapshot-list option').first()).toContainText('Before restore');
});

test('snapshots survive reload, remain per document and can be listed across unsaved documents', async ({ page }) => {
  await load(page, 'Unsaved snapshot\n'); await openSnapshots(page); await page.locator('#snapshot-create').click(); await expect(page.locator('#snapshot-list option')).toHaveCount(1); await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await load(page, 'Other\n', 'C:\\Other.md'); await openSnapshots(page); await expect(page.locator('#snapshot-list option')).toHaveCount(0); await page.locator('#snapshots-all').check(); await expect(page.locator('#snapshot-list option')).toHaveCount(1); await page.locator('#snapshot-delete').click(); await expect(page.locator('#snapshot-list option')).toHaveCount(0);
});

test('snapshot retention keeps the newest twenty and storage failure cannot replace a draft', async ({ page }) => {
  await page.evaluate(async () => { const { saveSnapshot, listSnapshots } = await import('./snapshots.js'); for (let index = 0; index < 23; index++) await saveSnapshot('retention', 'A.md', 'Text ' + index, { id: 'gfm', extensions: [] }, String(index)); window.retention = await listSnapshots('retention'); });
  expect(await page.evaluate(() => window.retention.length)).toBe(20);
  expect(await page.evaluate(() => [window.retention[0].label, window.retention.at(-1).label])).toEqual(['22', '3']);
  await load(page, 'Keep this\n'); await openSnapshots(page); await page.locator('#snapshot-create').click(); await expect(page.locator('#snapshot-list option')).toHaveCount(1);
  await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new Error('Quota full'); }; }); await page.locator('#snapshot-restore').click(); await expect(page.locator('#snapshot-status')).toContainText('unavailable or full'); expect(await output(page)).toBe('Keep this\n');
});

test('built-in and personal templates insert safely and custom templates survive reload', async ({ page }) => {
  await load(page, 'Before\n'); await page.locator('#editor p').click(); await page.keyboard.press('End'); await page.locator('[data-menu=insert] summary').click(); await page.getByRole('button', { name: 'Templates and snippets…', exact: true }).click();
  await page.locator('#template-name').fill('My snippet'); await page.locator('#template-source').fill('## Inserted\n\nNew **text**\n'); await page.locator('#template-save').click(); await page.locator('#template-insert').click(); expect(await output(page)).toContain('## Inserted');
  await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe('Before\n'); await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await page.locator('[data-menu=insert] summary').click(); await page.getByRole('button', { name: 'Templates and snippets…', exact: true }).click(); await expect(page.locator('#template-choice option')).toContainText(['Meeting notes', 'Incident report', 'Decision record', 'Action item', 'My snippet']);
});

test('document checklists report structure and never alter the document', async ({ page }) => {
  const source = '# Incident\n\n## Impact\n\nTODO investigate\n'; await load(page, source); await page.locator('[data-menu=edit] summary').click(); await page.getByRole('button', { name: 'Document checklist…', exact: true }).click(); await page.locator('#checklist-type').selectOption('incident');
  await expect(page.locator('#checklist-results')).toContainText('✓ Impact'); await expect(page.locator('#checklist-results')).toContainText('○ Root cause'); await expect(page.locator('#checklist-results')).toContainText('○ No TODO'); expect(await output(page)).toBe(source);
});

test('Ukrainian authoring controls fit a narrow dark viewport', async ({ page }) => {
  await page.addInitScript(() => window.__markdownEditorLanguage = 'uk-UA'); await page.reload(); await page.waitForFunction(() => window.markdownEditor); await page.setViewportSize({ width: 760, height: 500 }); await page.evaluate(() => document.documentElement.dataset.theme = 'dark'); await page.locator('#spelling-status').click();
  await expect(page.locator('#spelling-dialog h2')).toHaveText('Орфографія та термінологія'); const bounds = await page.locator('#spelling-dialog').boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.y + bounds.height).toBeLessThanOrEqual(500);
  await page.screenshot({ path: 'artifacts/screenshots/2.9-settings-uk-dark.png' });
});

test('long documents show partial-check status and spelling markup never leaks into exports', async ({ page }) => {
  await load(page, ('hello '.repeat(6001)) + '\n'); await expect(page.locator('#spelling-status')).toHaveText('Spelling: limited check', { timeout: 30000 });
  await load(page, 'helllo\n'); await checked(page); const html = await page.evaluate(() => window.markdownEditor.receive({ type: 'html' })); expect(html.html).toContain('helllo'); expect(html.html).not.toContain('spelling-errors'); expect(await output(page)).toBe('helllo\n');
});

test('snapshot restoration retains the disk baseline and restores its saved profile', async ({ page }) => {
  await load(page, 'Disk baseline\n', 'C:\\Notes\\A.md');
  await page.evaluate(async () => { const { saveSnapshot } = await import('./snapshots.js'); await saveSnapshot('c:\\notes\\a.md', 'A.md', 'Snapshot content\r\n', { id: 'obsidian', extensions: [] }); });
  await openSnapshots(page); await page.locator('#snapshot-restore').click(); await expect(page.locator('#snapshots-dialog')).not.toBeVisible(); expect(await output(page)).toBe('Snapshot content\r\n'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian');
  const recovery = await page.evaluate(() => window.markdownEditor.receive({ type: 'recovery' })); expect(recovery.savedMarkdown).toBe('Disk baseline\n');
});

test('snapshot restore cancellation preserves pending protected source and its backup', async ({ page }) => {
  await load(page, '<custom>original</custom>\n'); await openSnapshots(page); await page.locator('#snapshot-create').click(); await expect(page.locator('#snapshot-list option')).toHaveCount(1); await page.locator('#snapshots-dialog [data-close]').click();
  await page.locator('[data-menu=view] summary').click(); await page.locator('[data-v2=source]').click(); await page.locator('#source-editor').fill('<custom>pending edit</custom>\n');
  await openSnapshots(page); await page.locator('#snapshot-restore').click(); await expect(page.locator('#source-review-dialog')).toBeVisible(); await page.locator('[data-review=cancel]').click(); await expect(page.locator('#source-editor')).toHaveValue('<custom>pending edit</custom>\n');
  await openSnapshots(page); await expect(page.locator('#snapshot-list option')).toHaveCount(2);
});

test('a storage failure reports unsaved spelling settings without touching document source', async ({ page }) => {
  await load(page, 'helllo\n'); await checked(page); await openSettings(page); await page.locator('#spelling-personal').fill('helllo'); await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('Storage denied'); }; }); await page.locator('#spelling-apply').click(); await expect(page.locator('#notice')).toContainText('could not be saved'); await checked(page); expect(await issues(page)).toEqual([]); expect(await output(page)).toBe('helllo\n'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
});

test('spelling suggestions are reachable by the keyboard context-menu shortcut', async ({ page }) => {
  await load(page, 'helllo\n'); await checked(page); await page.locator('#editor p').click(); await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+F10');
  await expect(page.locator('#spelling-context').getByRole('menuitem', { name: 'hello', exact: true })).toBeVisible({ timeout: 20000 }); await page.keyboard.press('Home'); await page.keyboard.press('Enter'); expect(await output(page)).toBe('hello\n');
});

test('a long single text node stays bounded and reports a partial check', async ({ page }) => {
  await load(page, 'a'.repeat(300100) + ' helllo\n'); await expect(page.locator('#spelling-status')).toHaveText('Spelling: limited check', { timeout: 30000 }); expect(await issues(page)).toEqual([]);
});
