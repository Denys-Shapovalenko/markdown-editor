import { test, expect } from '@playwright/test';

const populate = (page, paths) => page.evaluate(paths => window.markdownEditor.receive({ type: 'recentFiles', payload: paths }), paths);
async function openFileMenu(page) { await page.locator('[data-menu=file] summary').click(); }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.hostMessages = []; window.chrome = { webview: { postMessage: message => window.hostMessages.push(message), addEventListener() {} } }; });
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
});

test('Recent files is a submenu limited to ten entries, with full path tooltips and native opening', async ({ page }) => {
  const paths = Array.from({ length: 14 }, (_, index) => `C:\\Notes\\Report ${index + 1}.md`);
  await populate(page, paths); await openFileMenu(page); await page.locator('#recent-files-trigger').hover();
  await expect(page.locator('#recent-files-menu')).toBeVisible(); await expect(page.locator('#recent-files-menu [role=menuitem]')).toHaveCount(10);
  await expect(page.locator('#recent-files-menu button').first()).toHaveText('Report 1.md'); await expect(page.locator('#recent-files-menu button').first()).toHaveAttribute('title', paths[0]);
  await page.locator('#recent-files-trigger').click(); await expect(page.locator('[data-menu=file]')).toHaveAttribute('open', ''); await expect(page.locator('#recent-files-menu')).toBeVisible();
  await page.locator('#recent-files-menu button').nth(9).click();
  expect(await page.evaluate(() => window.hostMessages.at(-1))).toMatchObject({ command: 'openRecent', path: paths[9] });
  await expect(page.locator('#recent-files-menu')).not.toBeVisible(); await expect(page.locator('#recent-dialog')).toHaveCount(0);
});

test('empty history keeps an enabled, visibly empty submenu without placeholder text', async ({ page }) => {
  await populate(page, []); await openFileMenu(page);
  await expect(page.locator('#recent-files-trigger')).toBeEnabled(); await page.locator('#recent-files-trigger').hover();
  await expect(page.locator('#recent-files-menu')).toBeVisible(); await expect(page.locator('#recent-files-menu')).toBeEmpty(); await expect(page.locator('#recent-files-trigger')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#recent-files-trigger').focus(); await page.keyboard.press('ArrowRight'); await expect(page.locator('#recent-files-trigger')).toBeFocused();
  await page.keyboard.press('Escape'); await expect(page.locator('#recent-files-menu')).not.toBeVisible();
});

test('keyboard opens the submenu, navigates entries and returns to the File menu with Left or Escape', async ({ page }) => {
  await populate(page, ['C:\\Notes\\One.md', 'C:\\Other\\Two.md']); await openFileMenu(page);
  await page.locator('#recent-files-trigger').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('#recent-files-menu button').first()).toBeFocused(); await page.keyboard.press('ArrowDown'); await expect(page.locator('#recent-files-menu button').last()).toBeFocused();
  await page.keyboard.press('Home'); await expect(page.locator('#recent-files-menu button').first()).toBeFocused();
  await page.keyboard.press('ArrowLeft'); await expect(page.locator('#recent-files-trigger')).toBeFocused(); await expect(page.locator('[data-menu=file]')).toHaveAttribute('open', '');
  await page.keyboard.press('Enter'); await expect(page.locator('#recent-files-menu button').first()).toBeFocused();
  await page.keyboard.press('Escape'); await expect(page.locator('#recent-files-trigger')).toBeFocused(); await expect(page.locator('[data-menu=file]')).toHaveAttribute('open', '');
});

test('submenu closes with its parent menu, outside clicks, and another menu item', async ({ page }) => {
  await populate(page, ['C:\\Notes\\One.md']); await openFileMenu(page); await page.locator('#recent-files-trigger').hover();
  await page.locator('[data-menu=edit] summary').click(); await expect(page.locator('#recent-files-menu')).not.toBeVisible();
  await openFileMenu(page); await page.locator('#recent-files-trigger').hover(); await page.locator('#editor').click(); await expect(page.locator('#recent-files-menu')).not.toBeVisible();
  await openFileMenu(page); await page.locator('#recent-files-trigger').hover(); await page.locator('[data-menu=file] [data-file=save]').hover(); await expect(page.locator('#recent-files-menu')).not.toBeVisible();
});

test('Ukrainian submenu with ten long paths fits a narrow dark viewport', async ({ page }) => {
  await page.addInitScript(() => { window.__markdownEditorLanguage = 'uk'; localStorage.setItem('markdown-editor.view-preferences.v1', JSON.stringify({ theme: 'dark' })); }); await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await page.setViewportSize({ width: 760, height: 500 });
  await populate(page, Array.from({ length: 10 }, (_, index) => `C:\\Long folder\\A very long document filename to check truncation ${index}.md`));
  await openFileMenu(page); await page.locator('#recent-files-trigger').hover();
  await expect(page.locator('#recent-files-trigger')).toHaveText('Нещодавні файли›');
  const bounds = await page.locator('#recent-files-menu').boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(760); expect(bounds.y + bounds.height).toBeLessThanOrEqual(500);
  await page.screenshot({ path: 'artifacts/screenshots/2.8.1-recent-submenu.png' });
});
