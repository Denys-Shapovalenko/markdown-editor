import { test, expect } from '@playwright/test';

const receive = (page, type, payload) => page.evaluate(([type, payload]) => window.markdownEditor.receive({ type, payload }), [type, payload]);
const load = (page, source, path = null) => page.evaluate(([source, path]) => window.markdownEditor.load(source, path?.split('\\').at(-1) ?? 'Untitled', { documentKey: path }), [source, path]);
const activate = (page, id) => receive(page, 'activateDocument', { id });
const output = page => page.evaluate(() => window.markdownEditor.export());
async function edit(page, text) { await page.locator('#editor p').click(); await page.keyboard.press('End'); await page.keyboard.type(text); }
async function sourceMode(page) { await page.locator('[data-menu=view] summary').click(); await page.locator('#menu-bar [data-v2=source]').click(); }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { window.hostMessages = []; window.chrome = { webview: { postMessage: message => window.hostMessages.push(message), addEventListener() {} } }; }); await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });

test('tabs preserve separate dirty, undo and redo histories across repeated switches', async ({ page }) => {
  await load(page, 'First\n'); await edit(page, ' edited'); const first = await output(page);
  await activate(page, 'second'); await load(page, 'Second\n'); await edit(page, ' change'); const second = await output(page);
  await activate(page, 'initial'); expect(await output(page)).toBe(first);
  await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe('First\n');
  await activate(page, 'second'); expect(await output(page)).toBe(second);
  await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe('Second\n');
  await activate(page, 'initial'); await page.evaluate(() => window.markdownEditor.features.undo(true)); expect(await output(page)).toBe(first);
  await activate(page, 'second'); await page.evaluate(() => window.markdownEditor.features.undo(true)); expect(await output(page)).toBe(second);
});
test('snapshots preserve adjacent text-node boundaries used by inline source metadata', async ({ page }) => {
  await load(page, '# Heading\n\nText **bold**.\n\n```js\nconst x = 1;\n```\n');
  await page.locator('#editor p').evaluate(p => { p.append(' First edit'); p.closest('#editor').dispatchEvent(new Event('input')); });
  await receive(page, 'saved', { name: 'First.md', documentKey: 'C:\\Notes\\First.md' });
  await page.locator('#editor p').evaluate(p => { p.append(' Second edit'); p.closest('#editor').dispatchEvent(new Event('input')); });
  const before = await output(page); const nodes = await page.locator('#editor p').evaluate(p => [...p.childNodes].map(node => node.textContent));
  await activate(page, 'second'); await load(page, 'Second\n'); await activate(page, 'initial');
  expect(await output(page)).toBe(before); expect(await page.locator('#editor p').evaluate(p => [...p.childNodes].map(node => node.textContent))).toEqual(nodes);
  await page.evaluate(() => window.markdownEditor.features.undo()); await page.evaluate(() => window.markdownEditor.features.undo(true)); expect(await output(page)).toBe(before);
});
test('pending source edits and recovery remain independent without forcing review on tab switches', async ({ page }) => {
  const original = '<custom>Protected</custom>\r\n';
  await load(page, original, 'C:\\Notes\\first.md'); await sourceMode(page); await page.locator('#source-editor').fill('Changed protected source\n');
  await activate(page, 'second'); await load(page, 'Second\n', 'C:\\Notes\\second.md');
  const recovery = await receive(page, 'documentRecovery', { id: 'initial' }); expect(recovery.markdown).toBe('Changed protected source\r\n'); expect(recovery.savedMarkdown).toBe(original);
  await activate(page, 'initial'); await expect(page.locator('#source-editor')).toHaveValue('Changed protected source\n'); await expect(page.locator('dialog[open]')).toHaveCount(0); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
});
test('source undo and redo stay with their document after switching tabs', async ({ page }) => {
  await load(page, 'First\n'); await sourceMode(page); await page.locator('#source-editor').fill('First changed\n');
  await activate(page, 'second'); await load(page, 'Second\n'); await sourceMode(page); await page.locator('#source-editor').fill('Second changed\n');
  await activate(page, 'initial'); await page.locator('#source-editor').focus(); await page.keyboard.press('Control+z'); await expect(page.locator('#source-editor')).toHaveValue('First\n');
  await activate(page, 'second'); await expect(page.locator('#source-editor')).toHaveValue('Second changed\n'); await page.locator('#source-editor').focus(); await page.keyboard.press('Control+z'); await expect(page.locator('#source-editor')).toHaveValue('Second\n');
  await activate(page, 'initial'); await page.locator('#source-editor').focus(); await page.keyboard.press('Control+y'); await expect(page.locator('#source-editor')).toHaveValue('First changed\n');
});
test('tab activation restores keyboard focus after the native busy lock and preserves source scrolling', async ({ page }) => {
  await load(page, 'First\n'); await edit(page, ' edit');
  await activate(page, 'second'); await load(page, Array.from({ length: 200 }, (_, index) => `Line ${index}`).join('\n')); await sourceMode(page);
  const source = page.locator('#source-editor'); await source.evaluate(source => { source.setSelectionRange(10, 10); source.scrollTop = 400; });
  const top = await source.evaluate(source => source.scrollTop);
  await page.evaluate(() => window.markdownEditor.receive({ type: 'busy', value: true }));
  await activate(page, 'initial'); await page.evaluate(() => window.markdownEditor.receive({ type: 'busy', value: false }));
  await expect(page.locator('#editor')).toBeFocused(); await page.keyboard.type(' keyboard'); expect(await output(page)).toContain('keyboard');
  await page.evaluate(() => window.markdownEditor.receive({ type: 'busy', value: true })); await activate(page, 'second'); await page.evaluate(() => window.markdownEditor.receive({ type: 'busy', value: false }));
  await expect(source).toBeFocused(); expect(await source.evaluate(source => source.scrollTop)).toBe(top); expect(await source.evaluate(source => source.selectionStart)).toBe(10);
});
test('profiles and saved baselines follow each tab and saving one does not mark another clean', async ({ page }) => {
  await load(page, 'First\n', 'C:\\Notes\\first.md'); await edit(page, ' dirty');
  await page.locator('#profile-review').click(); await page.locator('#profile-choice').selectOption('obsidian'); await page.locator('[data-profile=apply]').click();
  await activate(page, 'second'); await load(page, 'Second\n', 'C:\\Notes\\second.md'); await edit(page, ' changed');
  await receive(page, 'saved', { name: 'second.md', documentKey: 'C:\\Notes\\second.md' }); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await activate(page, 'initial'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
  await activate(page, 'second'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gfm'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
});
test('tab controls stay in the existing menu row and send accessible switch and close commands', async ({ page }) => {
  await receive(page, 'documentList', [{ id: 'initial', name: 'First.md', dirty: true }, { id: 'second', name: 'Second.md', dirty: false }]);
  await expect(page.locator('#document-tabs')).toHaveAttribute('role', 'tablist'); await page.getByRole('tab', { name: 'Second.md' }).click();
  expect(await page.evaluate(() => window.hostMessages.at(-1))).toMatchObject({ command: 'activateTab', documentId: 'second' });
  await page.getByRole('button', { name: 'Close First.md', exact: true }).click();
  expect(await page.evaluate(() => window.hostMessages.at(-1))).toMatchObject({ command: 'closeTab', documentId: 'initial' });
  await page.getByRole('button', { name: 'Close Second.md', exact: true }).click(); expect(await page.evaluate(() => window.hostMessages.at(-1).command)).toBe('closeTab');
  expect(await page.evaluate(() => window.hostMessages.at(-1).documentId)).toBe('second');
  await page.keyboard.press('Control+Tab'); expect(await page.evaluate(() => window.hostMessages.at(-1).command)).toBe('cycleTab');
  await page.keyboard.press('Control+w'); expect(await page.evaluate(() => window.hostMessages.at(-1).command)).toBe('closeTab');
  const boxes = await page.evaluate(() => ['#menu-bar', '#document-tabs', '.toolbar'].map(selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { y: r.y, bottom: r.bottom }; })); expect(boxes[1].y).toBe(boxes[0].y); expect(boxes[2].y).toBe(30);
});

test('inactive tab commands retain their target while change and keyboard commands use the active document', async ({ page }) => {
  await activate(page, 'opened'); await load(page, 'Opened file\n');
  await receive(page, 'documentList', [{ id: 'initial', name: 'Untitled', dirty: false }, { id: 'opened', name: 'Opened.md', dirty: false }, { id: 'other', name: 'Other.md', dirty: false }]);
  await page.getByRole('button', { name: 'Close Untitled', exact: true }).click();
  expect(await page.evaluate(() => window.hostMessages.at(-1))).toMatchObject({ command: 'closeTab', documentId: 'initial' });
  await page.getByRole('tab', { name: 'Other.md', exact: true }).click();
  expect(await page.evaluate(() => window.hostMessages.at(-1))).toMatchObject({ command: 'activateTab', documentId: 'other' });
  await edit(page, ' edited');
  expect(await page.evaluate(() => window.hostMessages.findLast(message => message.type === 'changed'))).toMatchObject({ documentId: 'opened', dirty: true });
  await page.keyboard.press('Control+w');
  expect(await page.evaluate(() => window.hostMessages.at(-1))).toMatchObject({ command: 'closeTab', documentId: 'opened' });
});

test('only an untouched empty document can be reused when opening a file', async ({ page }) => {
  expect((await receive(page, 'state')).reusableBlank).toBe(true);
  await load(page, ''); await edit(page, 'Keep this draft'); expect((await receive(page, 'state')).reusableBlank).toBe(false);
  await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe(''); expect((await receive(page, 'state')).dirty).toBe(false); expect((await receive(page, 'state')).reusableBlank).toBe(false);
  await load(page, ''); expect((await receive(page, 'state')).reusableBlank).toBe(true);
  await sourceMode(page); await page.locator('#source-editor').fill('Source draft'); await page.keyboard.press('Control+z');
  expect(await output(page)).toBe(''); expect((await receive(page, 'state')).reusableBlank).toBe(false);
  await load(page, ''); expect((await receive(page, 'state')).reusableBlank).toBe(true);
  await sourceMode(page); expect((await receive(page, 'state')).reusableBlank).toBe(true);
});

const folder = { root: 'C:\\Notes', skipped: 0, limited: false, files: [
  { path: 'C:\\Notes\\a.md', markdown: '# Alpha\r\n\r\n[Beta](b.md#target) #work\r\n' },
  { path: 'C:\\Notes\\b.md', markdown: '# Beta\r\n\r\n## Target\r\n\r\nFind this exact text\r\n' }
], open: [] };
test('folder search exposes path, line and exact source navigation including CRLF', async ({ page }) => {
  await receive(page, 'workspaceFiles', folder); await page.locator('#workspace-query').fill('exact text');
  await expect(page.locator('.workspace-result')).toHaveCount(1); await expect(page.locator('.workspace-result strong')).toHaveText('b.md:5'); await page.locator('.workspace-result').click();
  const message = await page.evaluate(() => window.hostMessages.at(-1)); expect(message.command).toBe('openWorkspace'); expect(message.path).toBe(folder.files[1].path);
  await load(page, folder.files[1].markdown, message.path); await receive(page, 'navigateSource', message);
  expect(await page.locator('#source-editor').evaluate(source => source.value.slice(source.selectionStart, source.selectionEnd))).toBe('exact text'); expect(await output(page)).toBe(folder.files[1].markdown);
});
test('folder navigation includes open edits, standard links, backlinks and tag locations', async ({ page }) => {
  await load(page, folder.files[0].markdown, folder.files[0].path);
  await receive(page, 'workspaceFiles', { ...folder, open: [{ ...folder.files[0], markdown: folder.files[0].markdown + 'Unsaved #draft\n', dirty: true, profile: { id: 'gfm' } }] });
  await page.locator('[data-workspace-mode=links]').click(); await expect(page.locator('.workspace-result strong')).toHaveText('b.md:3');
  await page.locator('[data-workspace-mode=tags]').click(); await expect(page.locator('.workspace-result')).toHaveCount(2);
  await page.locator('#workspace-query').fill('draft'); await expect(page.locator('.workspace-result span')).toHaveText('#draft');
  await page.locator('#workspace-close').click(); await load(page, folder.files[1].markdown, folder.files[1].path); await receive(page, 'workspaceFiles', folder);
  await page.locator('[data-workspace-mode=backlinks]').click(); await expect(page.locator('.workspace-result strong')).toHaveText('a.md:3');
});
test('recent paths are text and opening an entry uses the native host command', async ({ page }) => {
  const path = 'C:\\Notes\\<img onerror=alert(1)>.md'; await receive(page, 'recentFiles', [path]);
  await page.locator('[data-menu=file] summary').click(); await page.locator('#recent-files-trigger').hover();
  await expect(page.locator('#recent-files-menu img')).toHaveCount(0); await page.locator('#recent-files-menu [role=menuitem]').click(); expect(await page.evaluate(() => window.hostMessages.at(-1).path)).toBe(path);
});
test('Ukrainian tabs and folder navigation fit 760px with the dark theme', async ({ page }) => {
  await page.addInitScript(() => { window.__markdownEditorLanguage = 'uk-UA'; localStorage.setItem('markdown-editor.view-preferences.v1', JSON.stringify({ theme: 'dark' })); }); await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.setViewportSize({ width: 760, height: 650 });
  await load(page, folder.files[0].markdown, folder.files[0].path);
  await receive(page, 'documentList', [{ id: 'initial', name: 'Report with a long name.md', dirty: true }, { id: 'second', name: 'Another long document name.md', dirty: false }]);
  await receive(page, 'workspaceFiles', folder); await expect(page.locator('#workspace-title')).toHaveText('Навігація папкою'); await expect(page.locator('[data-workspace-mode=backlinks]')).toHaveText('Зворотні посилання');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/screenshots/2.8-tabs-workspace.png' });
});
test('Documents menu lists open documents with unsaved status and offers closing them all', async ({ page }) => {
  await receive(page, 'documentList', [{ id: 'initial', name: 'First.md', dirty: true }, { id: 'second', name: 'Second.md', dirty: false }]);
  await page.locator('[data-menu=documents] summary').click();
  const entries = page.locator('#documents-list button');
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toHaveAttribute('aria-current', 'true'); await expect(entries.first()).toContainText('Unsaved changes');
  await expect(entries.nth(1)).not.toContainText('Unsaved changes'); await expect(entries.nth(1)).not.toHaveAttribute('aria-current', 'true');
  await entries.nth(1).click();
  expect(await page.evaluate(() => window.hostMessages.at(-1))).toMatchObject({ command: 'activateTab', documentId: 'second' });
  await page.locator('[data-menu=documents] summary').click(); await page.locator('#close-all-documents').click();
  expect(await page.evaluate(() => window.hostMessages.at(-1).command)).toBe('closeAll');
});
