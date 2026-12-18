import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { openTableTools } from './ui-helpers.js';

const tableSource = 'Visible paragraph\n\n| A | B |\n| --- | --- |\n| One | Two |\n\nAfter table\n';
test.beforeEach(async ({ page }) => { await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });
async function load(page, source) { await page.evaluate(source => window.markdownEditor.load(source, 'A long document filename that belongs in the window title.md'), source); }
async function layout(page, mode) {
  await page.locator('#menu-bar [data-menu="view"] summary').click(); await page.locator(`[data-view-layout="${mode}"]`).click();
}

for (const width of [760, 1160, 1920]) for (const mode of ['page', 'full']) test(`compact ${mode} layout reserves two rows at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 }); await load(page, 'Document text\n'); await layout(page, mode);
  await expect(page.locator('header, .document-meta, #profile-bar')).toHaveCount(0);
  await expect(page.locator('#table-tools-trigger')).toBeHidden();
  const geometry = await page.evaluate(() => {
    const toolbar = document.querySelector('.toolbar'), editor = document.querySelector('#editor');
    return { menu: document.querySelector('#menu-bar').offsetHeight, toolbar: toolbar.offsetHeight, footer: document.querySelector('footer').offsetHeight, documentTop: editor.getBoundingClientRect().top, textTop: editor.firstElementChild.getBoundingClientRect().top, overflow: document.documentElement.scrollWidth - window.innerWidth, toolbarOverflow: toolbar.scrollWidth - toolbar.clientWidth };
  });
  expect(geometry.menu).toBe(30); expect(geometry.toolbar).toBe(40); expect(geometry.footer).toBe(24);
  expect(geometry.documentTop).toBeLessThanOrEqual(84); expect(geometry.textTop).toBeLessThanOrEqual(mode === 'full' ? 110 : 118);
  expect(geometry.overflow).toBe(0); expect(geometry.toolbarOverflow).toBe(0);
  if (mode === 'full') expect(await page.locator('#editor').evaluate(node => Math.abs(node.getBoundingClientRect().bottom - document.querySelector('footer').getBoundingClientRect().top))).toBeLessThanOrEqual(1);
  await expect(page.locator('#profile-review')).toHaveText('GFM ▾');
  await mkdir('artifacts/screenshots', { recursive: true }); await page.screenshot({ path: `artifacts/screenshots/2.7.1-${mode}-${width}.png` });
  expect(await page.evaluate(() => window.markdownEditor.export())).toBe('Document text\n');
});

test('table tools are contextual and opening, using, or dismissing them does not move the document', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 600 }); await load(page, tableSource);
  const before = await page.locator('#editor').boundingBox();
  await page.locator('#editor td').first().click(); await expect(page.locator('#table-tools-trigger')).toBeVisible();
  expect((await page.locator('#editor').boundingBox()).y).toBe(before.y);
  await openTableTools(page); expect((await page.locator('#editor').boundingBox()).y).toBe(before.y);
  const panel = await page.locator('#table-tools').boundingBox(); expect(panel.x).toBeGreaterThanOrEqual(0); expect(panel.x + panel.width).toBeLessThanOrEqual(760); expect(panel.y + panel.height).toBeLessThanOrEqual(576);
  await page.locator('#table-tools [data-table="rowAdd"]').click(); await expect(page.locator('#editor tr')).toHaveCount(3);
  await page.locator('#editor > p').last().click(); await expect(page.locator('#table-tools')).toBeHidden(); await expect(page.locator('#table-tools-trigger')).toBeHidden();
  expect((await page.locator('#editor').boundingBox()).y).toBe(before.y);
});

test('More commands preserve the selection and adapt across window resizing', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 600 }); await load(page, 'Text to format\n');
  await page.locator('#editor p').evaluate(node => { const range = document.createRange(); range.setStart(node.firstChild, 0); range.setEnd(node.firstChild, 4); node.closest('article').focus(); window.getSelection().removeAllRanges(); window.getSelection().addRange(range); document.dispatchEvent(new Event('selectionchange')); });
  await page.locator('#more-tools-trigger').click();
  await page.locator('#more-tools [data-command="strikeThrough"]').click();
  expect(await page.evaluate(() => window.markdownEditor.export())).toContain('~~Text~~');
  await expect(page.locator('#more-tools')).toBeHidden();
  await page.setViewportSize({ width: 1160, height: 850 }); await expect(page.locator('#more-tools-trigger')).toBeHidden(); await expect(page.locator('#more-tools [data-v2="find"]')).toBeVisible();
  await page.setViewportSize({ width: 760, height: 600 }); await page.locator('#more-tools-trigger').focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#more-tools button').first()).toBeFocused();
  await page.setViewportSize({ width: 1160, height: 850 }); await expect(page.locator('#more-tools button').first()).toBeFocused();
  await page.setViewportSize({ width: 760, height: 600 }); await expect(page.locator('#more-tools-trigger')).toBeFocused(); await page.keyboard.press('Enter');
  await page.keyboard.press('Escape'); await expect(page.locator('#more-tools-trigger')).toBeFocused();
});

test('profile settings live in the status bar and save state follows pending source edits', async ({ page }) => {
  await load(page, 'Original\n'); await page.locator('footer #profile-review').click(); await page.locator('#profile-choice').selectOption('obsidian'); await page.locator('[data-profile="apply"]').click();
  await expect(page.locator('#profile-review')).toHaveText('Obsidian ▾');
  await page.locator('#menu-bar [data-menu="view"] summary').click(); await page.locator('#menu-bar [data-v2="source"]').click(); await page.locator('#source-editor').fill('Edited\n');
  await expect(page.locator('footer #document-state')).toHaveText('Unsaved changes'); await expect(page).toHaveTitle(/^\* A long document filename/);
  await page.evaluate(() => window.markdownEditor.receive({ type: 'saved', payload: { name: 'Renamed.md' } }));
  await expect(page.locator('#document-state')).toHaveText('All changes saved'); await expect(page).toHaveTitle('Renamed.md — Markdown Editor');
});

test('Ukrainian contextual controls fit a narrow window in the dark theme', async ({ page }) => {
  await page.addInitScript(() => { window.__markdownEditorLanguage = 'uk-UA'; }); await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await page.setViewportSize({ width: 760, height: 600 }); await load(page, tableSource);
  await page.locator('#menu-bar [data-menu="view"] summary').click(); await page.locator('[data-view="theme"]').click();
  await page.locator('#editor td').first().click();
  expect(await page.locator('.toolbar').evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
  await expect(page.locator('#table-tools-trigger')).toHaveText('Інструменти таблиці'); await openTableTools(page);
  await page.screenshot({ path: 'artifacts/screenshots/2.7.1-table-tools-uk-dark.png' }); await page.keyboard.press('Escape');
  await page.locator('#more-tools-trigger').click(); await expect(page.locator('#more-tools-trigger')).toHaveText('Ще…');
  await page.screenshot({ path: 'artifacts/screenshots/2.7.1-more-uk-dark.png' });
});
