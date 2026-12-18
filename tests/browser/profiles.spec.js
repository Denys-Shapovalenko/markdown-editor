import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';

const fixtures = JSON.parse(await readFile(new URL('../fixtures/dialects.json', import.meta.url), 'utf8'));
const ids = ['gfm', 'commonmark', 'gitlab', 'php-extra', 'kramdown', 'mkdocs', 'obsidian'];
async function load(page, source = 'Plain paragraph\n', profile = 'gfm', documentKey = null) {
  await page.evaluate(({ source, profile, documentKey }) => window.markdownEditor.load(source, 'Profile.md', { profile, documentKey }), { source, profile, documentKey });
}
async function output(page) { return page.evaluate(() => window.markdownEditor.export()); }
async function choose(page, id) {
  await page.locator('#profile-review').click();
  await page.locator('#profile-choice').selectOption(id);
  await expect(page.locator('#profile-dialog')).toBeVisible();
  await page.locator('[data-profile="apply"]').click();
}
async function sourceMode(page) {
  await page.locator('#menu-bar [data-menu="view"] summary').click();
  await page.locator('#menu-bar [data-v2="source"]').click();
}
test.beforeEach(async ({ page }) => { await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });

for (const fixture of fixtures) test(`${fixture.profile} extensions survive opening, adjacent edits, save, source mode, and reload`, async ({ page }) => {
  const source = fixture.source + '\nUnrelated editable paragraph\n';
  await load(page, source, fixture.profile);
  expect(await output(page)).toBe(source);
  await expect(page.locator('#editor .opaque')).not.toHaveCount(0);
  await page.locator('#profile-review').click();
  for (const feature of fixture.features) await expect(page.locator(`#profile-report [data-feature="${feature}"]`)).toBeVisible();
  await page.locator('[data-profile="cancel"]').click();
  await page.locator('#editor > p').last().evaluate(node => { node.append(' edited'); node.dispatchEvent(new Event('input', { bubbles: true })); });
  const edited = await output(page); expect(edited).toContain(fixture.source);
  const save = await page.evaluate(() => window.markdownEditor.receive({ type: 'prepareSave' }));
  expect(save.cancelled).toBe(false); expect(save.markdown).toBe(edited);
  await page.evaluate(() => window.markdownEditor.receive({ type: 'saved', payload: { name: 'Profile.md' } }));
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await sourceMode(page); await expect(page.locator('#source-editor')).toHaveValue(edited);
  await sourceMode(page); expect(await output(page)).toBe(edited);
  await load(page, edited, fixture.profile); expect(await output(page)).toBe(edited);
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', fixture.profile);
});

test('profile selection requires confirmation, supports undo, and never dirties unchanged Markdown', async ({ page }) => {
  await load(page);
  await page.locator('#profile-review').click();
  await page.locator('#profile-choice').selectOption('obsidian');
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gfm');
  await page.keyboard.press('Escape'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gfm');
  await choose(page, 'obsidian');
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian');
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await page.evaluate(() => window.markdownEditor.features.undo());
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gfm');
  await page.evaluate(() => window.markdownEditor.features.undo(true));
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian');
  expect(await output(page)).toBe('Plain paragraph\n');
});

test('profiles are remembered by full path, retained by Save as, and isolated from unnamed documents', async ({ page }) => {
  await load(page, 'Plain paragraph\n', null, 'C:\\docs\\first.md'); await choose(page, 'obsidian');
  await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await load(page, 'Plain paragraph\n', null, 'c:\\DOCS\\FIRST.md'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian');
  await page.evaluate(() => window.markdownEditor.receive({ type: 'saved', payload: { name: 'copy.md', documentKey: 'C:\\other\\copy.md' } }));
  await choose(page, 'gitlab');
  await load(page, 'Plain paragraph\n', null, 'C:\\docs\\first.md'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian');
  await load(page, 'Plain paragraph\n', null, 'C:\\other\\copy.md'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gitlab');
  await load(page, 'Plain paragraph\n', null, 'C:\\elsewhere\\first.md'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gfm');
  await load(page); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gfm');
});

test('MkDocs extension choices change compatibility without converting the document', async ({ page }) => {
  const source = '| A |\n| --- |\n| B |\n\nInline $x$\n';
  await load(page, source, { id: 'mkdocs', extensions: [] }, 'C:\\mkdocs.md');
  await expect(page.locator('#editor table')).toHaveCount(0);
  await page.locator('#profile-review').click();
  await expect(page.locator('#profile-report [data-feature="tables"]')).toContainText('Outside selected profile');
  await page.locator('#profile-options input[value="tables"]').check();
  await page.locator('#profile-options input[value="math"]').check();
  await expect(page.locator('#profile-report [data-feature="math"]')).toContainText('Enabled in profile');
  await expect(page.locator('#profile-report [data-feature="math"]')).toContainText('Protected source');
  await page.locator('[data-profile="apply"]').click();
  await expect(page.locator('#editor table')).toHaveCount(1); expect(await output(page)).toBe(source);
  await load(page, source, null, 'C:\\mkdocs.md');
  const snapshot = await page.evaluate(() => window.markdownEditor.receive({ type: 'recovery' }));
  expect(snapshot.profile).toEqual({ id: 'mkdocs', extensions: ['math', 'tables'] });
});

test('recovery restores the recorded profile even when remembered settings have changed', async ({ page }) => {
  await load(page, 'Saved\n', 'obsidian', 'C:\\recovery.md');
  await sourceMode(page); await page.locator('#source-editor').fill('Saved\n\n![[Unsaved note]]\n');
  const snapshot = await page.evaluate(() => window.markdownEditor.receive({ type: 'recovery' }));
  await load(page, snapshot.savedMarkdown, 'gitlab', 'C:\\recovery.md');
  await page.evaluate(payload => window.markdownEditor.receive({ type: 'restoreDraft', payload }), snapshot);
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian');
  expect(await output(page)).toBe(snapshot.markdown); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
});

test('changing a footnote in source requires review and cancel keeps the pending edit', async ({ page }) => {
  const source = 'Text[^note]\n\n[^note]: Original\n'; await load(page, source, 'php-extra');
  await sourceMode(page); await page.locator('#source-editor').fill(source.replace('Original', 'Changed'));
  await page.evaluate(() => { window.pendingProfileSave = window.markdownEditor.receive({ type: 'prepareSave' }); });
  await expect(page.locator('#source-review-dialog')).toBeVisible(); await page.locator('[data-review="cancel"]').click();
  expect((await page.evaluate(() => window.pendingProfileSave)).cancelled).toBe(true);
  await expect(page.locator('#source-editor')).toHaveValue(source.replace('Original', 'Changed'));
  await page.evaluate(() => { window.pendingProfileSave = window.markdownEditor.receive({ type: 'prepareSave' }); });
  await page.locator('[data-review="confirm"]').click();
  expect((await page.evaluate(() => window.pendingProfileSave)).markdown).toBe(source.replace('Original', 'Changed'));
});

test('export explains literal fallback, cancellation changes nothing, and metadata retains the profile', async ({ page }) => {
  const source = 'Inline $x$\n\n```mermaid\ngraph LR\n```\n'; await load(page, source, 'gitlab');
  await page.evaluate(() => { window.pendingProfileExport = window.markdownEditor.receive({ type: 'prepareExport' }); });
  await expect(page.locator('#profile-export-note')).toBeVisible(); await expect(page.locator('#profile-choice')).toBeDisabled();
  await page.locator('[data-profile="cancel"]').click(); expect((await page.evaluate(() => window.pendingProfileExport)).cancelled).toBe(true);
  expect(await output(page)).toBe(source);
  await page.evaluate(() => { window.pendingProfileExport = window.markdownEditor.receive({ type: 'prepareExport' }); });
  await page.locator('[data-profile="apply"]').click(); expect((await page.evaluate(() => window.pendingProfileExport)).cancelled).toBe(false);
  const response = await page.evaluate(() => window.markdownEditor.receive({ type: 'html' }));
  expect(response.html).toContain('name="markdown-profile"'); expect(response.html).toContain('&quot;id&quot;:&quot;gitlab&quot;'); expect(response.html).toContain('data:image/svg+xml'); expect(response.html).not.toContain('<script');
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gitlab');
});

test('all profiles preserve active and unknown source without executing scripts or fetching embeds', async ({ page }) => {
  const requests = []; page.on('request', request => { if (request.url().startsWith('https://example.test')) requests.push(request.url()); });
  const source = '<script>window.profileExecuted = true</script>\n\n```mermaid\n%%{init: {securityLevel: loose}}%%\ngraph LR\n```\n\n![[https://example.test/embedded]]\n\nVisible\n';
  for (const id of ids) { await load(page, source, id); expect(await output(page)).toBe(source); }
  expect(await page.evaluate(() => window.profileExecuted)).toBeUndefined(); expect(requests).toEqual([]);
});

test('invalid remembered profiles and unavailable storage produce visible explanations', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('markdown-editor.profile.c:\\broken.md', '{"id":"unknown"}'));
  await load(page, 'Plain\n', null, 'C:\\broken.md');
  await expect(page.locator('#notice')).toContainText('invalid or unavailable'); await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'gfm');
  await page.locator('#profile-review').click(); await page.locator('[data-profile="apply"]').click();
  await load(page, 'Plain\n', null, 'C:\\broken.md'); await expect(page.locator('#notice')).not.toContainText('invalid or unavailable');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('Storage denied'); }; });
  await choose(page, 'obsidian'); await expect(page.locator('#notice')).toContainText('could not be remembered');
  await expect(page.locator('#profile-review')).toHaveAttribute('data-profile-id', 'obsidian');
});

test('profile UI and detected feature names follow the Ukrainian Windows language', async ({ page }) => {
  await page.addInitScript(() => { window.__markdownEditorLanguage = 'ru-RU'; });
  await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await load(page, 'Text[^note]\n\n[^note]: Note\n', 'obsidian');
  await expect(page.locator('#profile-review')).toHaveText('Obsidian ▾'); await expect(page.locator('#profile-review')).toHaveAttribute('aria-label', /Профіль документа/); await page.locator('#profile-review').click();
  await expect(page.locator('#profile-title')).toHaveText('Сумісність документа');
  await expect(page.locator('#profile-report [data-feature="footnotes"]')).toContainText('Виноски');
  await expect(page.locator('#profile-report [data-feature="footnotes"]')).toContainText('Захищене джерело');
});

test('typing extension delimiters keeps literal text after export and reload in Obsidian', async ({ page }) => {
  await load(page, '', 'obsidian'); await page.locator('#editor').click();
  const literal = '$x$ ==highlight== %%comment%% ^block Term: ??? note'; await page.keyboard.type(literal);
  const source = await output(page); await load(page, source, 'obsidian');
  await expect(page.locator('#editor .opaque')).toHaveCount(0); await expect(page.locator('#editor p')).toHaveText(literal);
});

test('dialect fixtures preserve protected bytes through adjacent edits in every profile and newline style', async ({ page }) => {
  const failures = await page.evaluate(({ fixtures, ids }) => {
    const failures = [];
    for (const fixture of fixtures) for (const id of ids) for (const newline of ['\n', '\r\n', '\r']) {
      const source = (fixture.source + '\nUnrelated editable paragraph\n').replace(/\n/g, newline);
      window.markdownEditor.load(source, 'Fixture.md', { profile: id });
      if (window.markdownEditor.export() !== source) failures.push(`${fixture.profile}/${id}: opening`);
      const paragraph = document.querySelector('#editor > p:last-child'); paragraph.append(' edited'); paragraph.dispatchEvent(new Event('input', { bubbles: true }));
      if (!window.markdownEditor.export().includes(fixture.source.replace(/\n/g, newline))) failures.push(`${fixture.profile}/${id}: edit`);
    }
    return failures;
  }, { fixtures, ids });
  expect(failures).toEqual([]);
});

test('profile report fits a small viewport and remains readable with the dark theme', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 600 }); await load(page, fixtures.at(-1).source, 'obsidian');
  await page.locator('#profile-review').click();
  await expect(page.locator('#profile-dialog')).toBeVisible();
  const geometry = await page.locator('#profile-dialog').evaluate(node => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: window.innerWidth, height: window.innerHeight, overflow: node.scrollWidth - node.clientWidth }; });
  expect(geometry.left).toBeGreaterThanOrEqual(0); expect(geometry.right).toBeLessThanOrEqual(geometry.width); expect(geometry.top).toBeGreaterThanOrEqual(0); expect(geometry.bottom).toBeLessThanOrEqual(geometry.height); expect(geometry.overflow).toBeLessThan(2);
  await mkdir('artifacts/screenshots', { recursive: true }); await page.screenshot({ path: 'artifacts/screenshots/2.7-profile-report-small.png' });
  await page.locator('[data-profile="cancel"]').click();
  await page.locator('#menu-bar [data-menu="view"] summary').click(); await page.locator('[data-view="theme"]').click();
  await page.locator('#profile-review').click(); await page.screenshot({ path: 'artifacts/screenshots/2.7-profile-report-dark.png' });
  await page.locator('#profile-choice').selectOption('mkdocs'); await expect(page.locator('#profile-options')).toBeVisible();
  const widths = await page.locator('#profile-options input').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
  expect(widths.every(width => width > 0 && width < 40)).toBe(true);
  await page.screenshot({ path: 'artifacts/screenshots/2.7-mkdocs-options-dark.png' });
});
